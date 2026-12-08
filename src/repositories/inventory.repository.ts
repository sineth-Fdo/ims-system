import "server-only";
import type { Db, TxClient } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { StockTransactionType } from "@/generated/prisma/enums";
import { BusinessRuleError } from "@/lib/errors";
import { dec, roundCost, roundMoney, type Decimal } from "@/lib/money";

/**
 * The only code that changes stock (docs/DATABASE_DESIGN.md §3.6, §6, §7; BUSINESS_RULES STK-01..04).
 *
 * Every change goes through applyMovement(), which in one transaction:
 *   1. updates InventoryLevel with a single atomic SQL statement, and
 *   2. appends exactly one StockTransaction row with the quantity and cost after the change.
 * So the level is always the sum of the ledger, and there is no "read, then write" gap.
 *
 *   * Stock in:  quantity += q and the weighted average cost is recomputed in the same UPDATE:
 *                newAvg = (oldQty × oldAvg + q × unitCost) / (oldQty + q), rounded to 4 dp.
 *   * Stock out: quantity -= q only WHERE quantity >= q. Under READ COMMITTED a concurrent
 *                transaction waits on the row lock, then re-checks the WHERE against the committed
 *                row, so two requests can never both take the last unit. The average is unchanged;
 *                the stock leaves at the current average cost.
 *   * Stock out at a set cost (returns to the supplier, docs/DATABASE_DESIGN.md §7): the units
 *                leave at the cost they came in at, and the average of what remains is recomputed
 *                in the same UPDATE: (qty × avg − q × cost) / (qty − q), never below 0. When
 *                nothing remains the average is kept, like any stock-out to zero.
 *   * The CHECK (quantity >= 0) constraint is the final safety net.
 *
 * Callers must call it inside prisma.$transaction, and process lines in a consistent order
 * (sorted by product id, then location) so concurrent documents lock rows in the same order
 * and cannot deadlock. A sale locks its level rows up front (lockLevels) to check every line and
 * to read the cost it will leave at; applyMovement then re-checks atomically as usual.
 */

/** Whether each movement type adds stock to (in) or removes it from (out) its location. */
export const MOVEMENT_DIRECTION: Record<StockTransactionType, "in" | "out"> = {
  OPENING: "in",
  PURCHASE_RECEIPT: "in",
  SALE: "out",
  SALE_RETURN: "in",
  PURCHASE_RETURN: "out",
  ADJUSTMENT_IN: "in",
  ADJUSTMENT_OUT: "out",
  DAMAGE_OUT: "out",
  DAMAGE_IN: "in",
  WRITE_OFF: "out",
  SALE_VOID: "in",
  TRANSFER_OUT: "out",
  TRANSFER_IN: "in",
};

export type LevelState = { quantity: Decimal; averageCost: Decimal };

/** Where a movement came from. Exactly one source per ledger row (CHECK in the database). */
export type MovementSource =
  | { stockAdjustmentItemId: string }
  | { purchaseItemId: string }
  | { purchaseReturnItemId: string }
  | { saleItemId: string }
  | { salesReturnItemId: string };

export type StockMovement = {
  productId: string;
  locationId: string;
  type: StockTransactionType;
  /** Always positive; the direction comes from the type. */
  quantity: Decimal;
  /**
   * Stock in: the incoming cost (required). Stock out: normally ignored (it leaves at the current
   * average); with `exitAtCost` the units leave at this cost and the remaining average is recomputed.
   */
  unitCost?: Decimal;
  exitAtCost?: boolean;
  source: MovementSource;
  /** SALE_VOID: the SALE ledger row this movement reverses (required for that type, CHECK). */
  reversalOfId?: bigint;
  reason?: string | null;
  createdById: string;
};

export type AppliedMovement = {
  transactionId: bigint;
  quantityChange: Decimal;
  quantityAfter: Decimal;
  unitCost: Decimal;
  averageCostAfter: Decimal;
};

/** Thrown when a stock-out asks for more than is on hand. Nothing is written. */
export class InsufficientStockError extends BusinessRuleError {
  constructor(
    public readonly productId: string,
    public readonly locationId: string,
    public readonly available: Decimal,
    public readonly requested: Decimal,
  ) {
    super("INSUFFICIENT_STOCK", `Not enough stock: ${available.toString()} available, ${requested.toString()} needed.`, {
      productId,
      locationId,
      available: available.toString(),
      requested: requested.toString(),
    });
  }
}

type LevelRow = { quantity: string; averageCost: string };

const toState = (row: LevelRow): LevelState => ({ quantity: dec(row.quantity), averageCost: dec(row.averageCost) });

/** Current level without locking (0 / 0 when the product never had stock there). */
export async function readLevel(db: Db, productId: string, locationId: string): Promise<LevelState> {
  const rows = await db.$queryRaw<LevelRow[]>`
    SELECT quantity::text AS quantity, average_cost::text AS "averageCost"
      FROM inventory_level
     WHERE product_id = ${productId}::uuid AND location_id = ${locationId}::uuid`;
  return rows[0] ? toState(rows[0]) : { quantity: dec(0), averageCost: dec(0) };
}

/**
 * Lock a level row for the rest of the transaction and return it. Use it when a decision
 * depends on the current quantity (a stock count), so nothing changes between reading and writing.
 * When the row doesn't exist yet there is nothing to lock; the later INSERT … ON CONFLICT is atomic.
 */
export async function lockLevel(tx: TxClient, productId: string, locationId: string): Promise<LevelState> {
  const rows = await tx.$queryRaw<LevelRow[]>`
    SELECT quantity::text AS quantity, average_cost::text AS "averageCost"
      FROM inventory_level
     WHERE product_id = ${productId}::uuid AND location_id = ${locationId}::uuid
       FOR UPDATE`;
  return rows[0] ? toState(rows[0]) : { quantity: dec(0), averageCost: dec(0) };
}

/**
 * Lock the level rows of several products at one location, in product-id order (the lock order
 * used everywhere), and return them. Products that never had stock there are absent (quantity 0).
 */
export async function lockLevels(tx: TxClient, productIds: string[], locationId: string): Promise<Map<string, LevelState>> {
  const rows = await tx.$queryRaw<(LevelRow & { productId: string })[]>`
    SELECT product_id::text AS "productId", quantity::text AS quantity, average_cost::text AS "averageCost"
      FROM inventory_level
     WHERE product_id = ANY(${productIds}::uuid[]) AND location_id = ${locationId}::uuid
     ORDER BY product_id
       FOR UPDATE`;
  return new Map(rows.map((r) => [r.productId, toState(r)]));
}

async function increase(tx: TxClient, productId: string, locationId: string, quantity: Decimal, unitCost: Decimal): Promise<LevelState> {
  const rows = await tx.$queryRaw<LevelRow[]>`
    INSERT INTO inventory_level AS l (product_id, location_id, quantity, average_cost, created_at, updated_at)
    VALUES (${productId}::uuid, ${locationId}::uuid, ${quantity.toString()}::numeric, ${unitCost.toString()}::numeric, now(), now())
    ON CONFLICT (product_id, location_id) DO UPDATE SET
      average_cost = CASE
        WHEN l.quantity <= 0 THEN EXCLUDED.average_cost
        ELSE round((l.quantity * l.average_cost + EXCLUDED.quantity * EXCLUDED.average_cost) / (l.quantity + EXCLUDED.quantity), 4)
      END,
      quantity = l.quantity + EXCLUDED.quantity,
      updated_at = now()
    RETURNING quantity::text AS quantity, average_cost::text AS "averageCost"`;
  return toState(rows[0]);
}

async function decrease(tx: TxClient, productId: string, locationId: string, quantity: Decimal, exitCost: Decimal | null): Promise<LevelState> {
  // Every SET expression sees the row as it was before the UPDATE.
  const averageCost =
    exitCost === null
      ? Prisma.sql`average_cost`
      : Prisma.sql`CASE
          WHEN quantity - ${quantity.toString()}::numeric <= 0 THEN average_cost
          ELSE greatest(round((quantity * average_cost - ${quantity.toString()}::numeric * ${exitCost.toString()}::numeric)
                              / (quantity - ${quantity.toString()}::numeric), 4), 0)
        END`;
  const rows = await tx.$queryRaw<LevelRow[]>`
    UPDATE inventory_level
       SET average_cost = ${averageCost}, quantity = quantity - ${quantity.toString()}::numeric, updated_at = now()
     WHERE product_id = ${productId}::uuid AND location_id = ${locationId}::uuid
       AND quantity >= ${quantity.toString()}::numeric
    RETURNING quantity::text AS quantity, average_cost::text AS "averageCost"`;
  if (!rows[0]) {
    const { quantity: available } = await readLevel(tx, productId, locationId);
    throw new InsufficientStockError(productId, locationId, available, quantity);
  }
  return toState(rows[0]);
}

/** Change one product's stock at one location and record it in the ledger. See the file comment. */
export async function applyMovement(tx: TxClient, movement: StockMovement): Promise<AppliedMovement> {
  const quantity = dec(movement.quantity);
  if (!quantity.isFinite() || quantity.lte(0)) throw new Error(`Movement quantity must be positive, got ${quantity.toString()}`);
  const direction = MOVEMENT_DIRECTION[movement.type];

  let after: LevelState;
  let unitCost: Decimal;
  if (direction === "in") {
    if (movement.unitCost === undefined) throw new Error(`A unit cost is required for ${movement.type}`);
    unitCost = roundCost(movement.unitCost);
    if (unitCost.isNegative()) throw new Error("Unit cost cannot be negative");
    after = await increase(tx, movement.productId, movement.locationId, quantity, unitCost);
  } else if (movement.exitAtCost) {
    if (movement.unitCost === undefined) throw new Error(`exitAtCost needs a unit cost for ${movement.type}`);
    unitCost = roundCost(movement.unitCost);
    if (unitCost.isNegative()) throw new Error("Unit cost cannot be negative");
    after = await decrease(tx, movement.productId, movement.locationId, quantity, unitCost);
  } else {
    after = await decrease(tx, movement.productId, movement.locationId, quantity, null);
    unitCost = after.averageCost; // an issue never changes the average, so this is the cost it left at
  }

  const quantityChange = direction === "in" ? quantity : quantity.negated();
  const row = await tx.stockTransaction.create({
    data: {
      productId: movement.productId,
      locationId: movement.locationId,
      type: movement.type,
      quantityChange: quantityChange.toString(),
      quantityAfter: after.quantity.toString(),
      unitCost: unitCost.toString(),
      totalCost: roundMoney(quantityChange.times(unitCost)).toString(),
      averageCostAfter: after.averageCost.toString(),
      ...movement.source,
      reversalOfId: movement.reversalOfId ?? null,
      reason: movement.reason ?? null,
      createdById: movement.createdById,
    },
    select: { id: true },
  });
  return { transactionId: row.id, quantityChange, quantityAfter: after.quantity, unitCost, averageCostAfter: after.averageCost };
}

/** True if the product has ever had a stock movement (anywhere). */
export async function hasMovements(db: Db, productId: string): Promise<boolean> {
  const row = await db.stockTransaction.findFirst({ where: { productId }, select: { id: true } });
  return !!row;
}

export type LedgerMismatch = {
  productId: string;
  locationId: string;
  levelQuantity: string;
  ledgerQuantity: string;
  lastQuantityAfter: string | null;
  levelAverageCost: string;
  lastAverageCostAfter: string | null;
};

/**
 * Reconciliation (docs/DATABASE_DESIGN.md §4.6). Every (product, location) must satisfy:
 *   * level quantity = sum of the ledger's quantity changes
 *   * level quantity and average cost = the latest ledger row's quantityAfter / averageCostAfter
 * Returns the pairs that don't. An empty list means stock and ledger agree.
 */
export async function findLedgerMismatches(db: Db, productIds?: string[]): Promise<LedgerMismatch[]> {
  const ids = productIds ?? null;
  return db.$queryRaw<LedgerMismatch[]>`
    WITH ledger AS (
      SELECT product_id, location_id, sum(quantity_change) AS qty
        FROM stock_transaction
       WHERE ${ids}::uuid[] IS NULL OR product_id = ANY(${ids}::uuid[])
       GROUP BY product_id, location_id
    ), latest AS (
      SELECT DISTINCT ON (product_id, location_id) product_id, location_id, quantity_after, average_cost_after
        FROM stock_transaction
       WHERE ${ids}::uuid[] IS NULL OR product_id = ANY(${ids}::uuid[])
       ORDER BY product_id, location_id, id DESC
    ), levels AS (
      SELECT product_id, location_id, quantity, average_cost
        FROM inventory_level
       WHERE ${ids}::uuid[] IS NULL OR product_id = ANY(${ids}::uuid[])
    )
    SELECT product_id::text AS "productId", location_id::text AS "locationId",
           coalesce(levels.quantity, 0)::text AS "levelQuantity",
           coalesce(ledger.qty, 0)::text AS "ledgerQuantity",
           latest.quantity_after::text AS "lastQuantityAfter",
           coalesce(levels.average_cost, 0)::text AS "levelAverageCost",
           latest.average_cost_after::text AS "lastAverageCostAfter"
      FROM levels
      FULL JOIN ledger USING (product_id, location_id)
      LEFT JOIN latest USING (product_id, location_id)
     WHERE coalesce(levels.quantity, 0) <> coalesce(ledger.qty, 0)
        OR (latest.product_id IS NOT NULL AND latest.quantity_after <> coalesce(levels.quantity, 0))
        OR (latest.product_id IS NOT NULL AND latest.average_cost_after <> coalesce(levels.average_cost, 0))`;
}
