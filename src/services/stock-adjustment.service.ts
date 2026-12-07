import "server-only";
import { prisma, type Db, type TxClient } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { StockTransactionType } from "@/generated/prisma/enums";
import type { ServiceContext } from "@/lib/context";
import { withDbRetry } from "@/lib/db-errors";
import { BusinessRuleError, ConflictError, NotFoundError } from "@/lib/errors";
import { can, requirePermission, type PermissionSubject } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { dec, type Decimal } from "@/lib/money";
import { searchTokens } from "@/lib/catalog/normalize";
import { isWholeNumber } from "@/lib/validations/common";
import type { AdjustmentInput, AdjustmentListQuery, AdjustmentType } from "@/lib/validations/inventory";
import { applyMovement, lockLevel, type LevelState } from "@/repositories/inventory.repository";
import { recordAudit } from "./audit.service";
import { nextDocumentNumber } from "./document-number.service";
import { getStockLocations, type StockLocation, type StockLocations } from "./inventory.service";

/**
 * Stock adjustments (BUSINESS_RULES STK-01..12). An adjustment is posted at once (no approval
 * step) by a user with inventory.adjust, gets an ADJ number, and is never edited or deleted:
 * a mistake is corrected by posting another adjustment.
 *
 * | Type             | Location        | Ledger rows                           | Cost                          |
 * |------------------|-----------------|---------------------------------------|-------------------------------|
 * | OPENING          | sellable        | OPENING (in)                          | entered (sets the average)    |
 * | FOUND            | sellable        | ADJUSTMENT_IN                         | entered (averaged in)         |
 * | COUNT_CORRECTION | sellable        | ADJUSTMENT_IN or _OUT for the gap     | in: current average; out: avg |
 * | MISSING          | sellable        | ADJUSTMENT_OUT                        | current average               |
 * | DAMAGE           | sellable→damaged| DAMAGE_OUT + DAMAGE_IN (a move)       | current average, carried over |
 * | WRITE_OFF        | damaged         | WRITE_OFF                             | damaged location's average    |
 *
 * Costs: only users with products.view_cost may enter a unit cost. For anyone else (and when
 * none is entered) stock comes in at the current average cost, else the product's reference
 * purchase price. Opening stock and found stock need a known cost, so for a product with no
 * cost history a cost-permitted user must type one.
 *
 * Opening stock is allowed only while the product has no stock movements at all (STK-05).
 * Archived products can't be adjusted (restore them first); they can't hold stock anyway.
 */

type LineProduct = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  allowFractionalQty: boolean;
  archivedAt: Date | null;
  purchasePrice: Prisma.Decimal | null;
};

type Plan = { from: StockLocation; to: StockLocation | null };

function planFor(type: AdjustmentType, locations: StockLocations): Plan {
  switch (type) {
    case "DAMAGE":
      return { from: locations.main, to: locations.damaged };
    case "WRITE_OFF":
      return { from: locations.damaged, to: null };
    default:
      return { from: locations.main, to: null };
  }
}

const lineError = (index: number, code: string, message: string, field = "quantity") =>
  new BusinessRuleError(code, message, { fieldErrors: { [`lines.${index}.${field}`]: [message] } });

const fmtQty = (q: Decimal, unit: string) => `${q.toString()} ${unit}`;

export type PostedAdjustment = { id: string; adjustmentNumber: string; replayed: boolean };

export async function postAdjustment(ctx: ServiceContext, input: AdjustmentInput): Promise<PostedAdjustment> {
  requirePermission(ctx.user, "inventory.adjust");

  // A repeated submit (double click, network retry) returns the adjustment already posted.
  const replay = await findByIdempotencyKey(ctx, input.idempotencyKey);
  if (replay) return replay;

  await consumeRateLimit(`adjust:${ctx.user.id}`, RATE_LIMITS.stockAdjustment);
  const locations = await getStockLocations();
  const plan = planFor(input.type, locations);

  try {
    // The whole posting is one transaction. A deadlock or serialization failure rolls all of it
    // back, so re-running it is safe (withDbRetry).
    return await withDbRetry(() =>
      prisma.$transaction((tx) => post(tx, ctx, input, plan), { maxWait: 5_000, timeout: 30_000 }),
    );
  } catch (error) {
    // Two identical submits raced: the loser hits the unique idempotency key. Return the winner.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const winner = await findByIdempotencyKey(ctx, input.idempotencyKey);
      if (winner) return winner;
    }
    throw error;
  }
}

async function findByIdempotencyKey(ctx: ServiceContext, key: string, db: Db = prisma): Promise<PostedAdjustment | null> {
  const existing = await db.stockAdjustment.findUnique({
    where: { idempotencyKey: key },
    select: { id: true, adjustmentNumber: true, createdById: true },
  });
  if (!existing) return null;
  if (existing.createdById !== ctx.user.id) throw new ConflictError("This form was already submitted by another user. Reload the page.");
  return { id: existing.id, adjustmentNumber: existing.adjustmentNumber, replayed: true };
}

async function post(tx: TxClient, ctx: ServiceContext, input: AdjustmentInput, plan: Plan): Promise<PostedAdjustment> {
  // Identical submits queue up here (a lock on the key, released at commit). The second one then
  // sees the first one's adjustment and returns it, instead of failing on a rule the first one changed.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 0))`;
  const replay = await findByIdempotencyKey(ctx, input.idempotencyKey, tx);
  if (replay) return replay;

  const canSetCost = can(ctx.user, "products.view_cost");
  const productIds = input.lines.map((l) => l.productId);

  // Lock the products in id order. A share lock is enough to stop the product being archived
  // while its stock changes. Opening stock takes an exclusive lock, so two opening entries for
  // the same product can't both pass the "no movements yet" check.
  if (input.type === "OPENING") {
    await tx.$queryRaw`SELECT id FROM product WHERE id = ANY(${productIds}::uuid[]) ORDER BY id FOR UPDATE`;
  } else {
    await tx.$queryRaw`SELECT id FROM product WHERE id = ANY(${productIds}::uuid[]) ORDER BY id FOR SHARE`;
  }
  const products = new Map(
    (
      await tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, sku: true, name: true, unit: true, allowFractionalQty: true, archivedAt: true, purchasePrice: true },
      })
    ).map((p) => [p.id, p as LineProduct]),
  );
  const withMovements =
    input.type === "OPENING"
      ? new Set((await tx.stockTransaction.findMany({ where: { productId: { in: productIds } }, distinct: ["productId"], select: { productId: true } })).map((r) => r.productId))
      : new Set<string>();

  // Validate every line before writing anything, reporting errors against the form row.
  input.lines.forEach((line, index) => {
    const product = products.get(line.productId);
    if (!product) throw lineError(index, "PRODUCT_NOT_FOUND", "This product no longer exists.", "productId");
    if (product.archivedAt) throw lineError(index, "PRODUCT_ARCHIVED", `"${product.name}" is archived. Restore it before changing its stock.`, "productId");
    if (!product.allowFractionalQty && !isWholeNumber(line.quantity)) {
      throw lineError(index, "WHOLE_UNITS_ONLY", `"${product.name}" is counted in whole ${product.unit}.`);
    }
    if (withMovements.has(product.id)) {
      throw lineError(
        index,
        "OPENING_NOT_ALLOWED",
        `"${product.name}" already has stock movements, so it can't get opening stock. Use a stock count instead.`,
        "productId",
      );
    }
  });

  const adjustment = await tx.stockAdjustment.create({
    data: {
      adjustmentNumber: await nextDocumentNumber(tx, "ADJUSTMENT"),
      type: input.type,
      locationId: plan.from.id,
      toLocationId: plan.to?.id ?? null,
      reason: input.reason,
      notes: input.notes,
      idempotencyKey: input.idempotencyKey,
      createdById: ctx.user.id,
    },
    select: { id: true, adjustmentNumber: true },
  });

  // Lines in product-id order: concurrent documents lock inventory rows in the same order (no deadlocks).
  const ordered = input.lines.map((line, index) => ({ line, index })).sort((a, b) => a.line.productId.localeCompare(b.line.productId));
  let posted = 0;
  for (const { line, index } of ordered) {
    const product = products.get(line.productId)!;
    const level = await lockLevel(tx, product.id, plan.from.id);
    const entered = dec(line.quantity);

    // How much moves, in which direction, at what cost.
    let change: Decimal; // signed, at plan.from
    let countedQuantity: Decimal | null = null;
    if (input.type === "COUNT_CORRECTION") {
      countedQuantity = entered;
      change = entered.minus(level.quantity);
      if (change.isZero()) continue; // the count matches the records: nothing to post for this line
    } else {
      change = input.type === "OPENING" || input.type === "FOUND" ? entered : entered.negated();
    }

    if (change.isNegative() && level.quantity.lt(change.abs())) {
      throw lineError(
        index,
        "INSUFFICIENT_STOCK",
        `Only ${fmtQty(level.quantity, product.unit)} of "${product.name}" at ${plan.from.name}; ${fmtQty(change.abs(), product.unit)} needed.`,
      );
    }
    const unitCost = change.isNegative() ? level.averageCost : incomingCost(input.type, line.unitCost, level, product, canSetCost, index);

    const item = await tx.stockAdjustmentItem.create({
      data: {
        adjustmentId: adjustment.id,
        productId: product.id,
        quantityChange: change.toString(),
        quantityBefore: level.quantity.toString(),
        countedQuantity: countedQuantity?.toString() ?? null,
        unitCost: unitCost.toString(),
        reason: line.reason,
      },
      select: { id: true },
    });
    const reason = [input.reason, line.reason].filter(Boolean).join(" · ");
    const common = { productId: product.id, source: { stockAdjustmentItemId: item.id }, reason, createdById: ctx.user.id };

    const out = await applyMovement(tx, {
      ...common,
      locationId: plan.from.id,
      type: ledgerType(input.type, change),
      quantity: change.abs(),
      unitCost,
    });
    if (plan.to) {
      // The damaged location receives the units at the cost they left the shop floor at.
      await applyMovement(tx, { ...common, locationId: plan.to.id, type: "DAMAGE_IN", quantity: change.abs(), unitCost: out.unitCost });
    }
    posted++;
  }

  if (!posted) {
    throw new BusinessRuleError("NO_CHANGE", "Every counted quantity matches the stock on record, so there is nothing to post.");
  }

  await recordAudit(tx, ctx, {
    action: "inventory.adjustment_posted",
    entityType: "StockAdjustment",
    entityId: adjustment.id,
    changes: { adjustmentNumber: adjustment.adjustmentNumber, type: input.type, lines: posted, reason: input.reason },
  });
  return { id: adjustment.id, adjustmentNumber: adjustment.adjustmentNumber, replayed: false };
}

function ledgerType(type: AdjustmentType, change: Decimal): StockTransactionType {
  switch (type) {
    case "OPENING":
      return "OPENING";
    case "DAMAGE":
      return "DAMAGE_OUT";
    case "WRITE_OFF":
      return "WRITE_OFF";
    default:
      return change.isNegative() ? "ADJUSTMENT_OUT" : "ADJUSTMENT_IN";
  }
}

/** Cost per unit for stock coming in. See the file comment for the rules. */
function incomingCost(
  type: AdjustmentType,
  entered: string | null,
  level: LevelState,
  product: LineProduct,
  canSetCost: boolean,
  index: number,
): Decimal {
  if (canSetCost && entered !== null) return dec(entered);
  // The average is meaningful once the product has had stock here (it is kept when stock reaches 0).
  const hasAverage = level.quantity.gt(0) || level.averageCost.gt(0);
  if (hasAverage) return level.averageCost;
  if (product.purchasePrice !== null) return dec(product.purchasePrice);
  if ((type === "OPENING" || type === "FOUND") && canSetCost) {
    throw lineError(index, "COST_REQUIRED", `Enter the cost per unit of "${product.name}".`, "unitCost");
  }
  // No cost is known and this user may not set one: value it at 0 rather than guess. Owners
  // can see these in the stock card (cost 0) and correct the reference price.
  return dec(0);
}

// ── Reading ─────────────────────────────────────────────────────────────────

export async function listAdjustments(user: PermissionSubject, query: AdjustmentListQuery) {
  requirePermission(user, "inventory.view");
  const and: Prisma.StockAdjustmentWhereInput[] = [];
  if (query.type) and.push({ type: query.type });
  for (const token of searchTokens(query.q)) {
    and.push({
      OR: [
        { adjustmentNumber: { contains: token.toUpperCase() } },
        { reason: { contains: token, mode: "insensitive" } },
        { items: { some: { product: { OR: [{ name: { contains: token, mode: "insensitive" } }, { sku: { contains: token.toUpperCase() } }] } } } },
      ],
    });
  }
  const where: Prisma.StockAdjustmentWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.stockAdjustment.findMany({
      where,
      select: {
        id: true,
        adjustmentNumber: true,
        type: true,
        reason: true,
        postedAt: true,
        location: { select: { name: true } },
        toLocation: { select: { name: true } },
        createdBy: { select: { fullName: true } },
        _count: { select: { items: true } },
      },
      orderBy: [{ postedAt: "desc" }, { adjustmentNumber: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.stockAdjustment.count({ where }),
  ]);
  return { rows, total, page: query.page, pageSize: query.pageSize };
}
export type AdjustmentListRow = Awaited<ReturnType<typeof listAdjustments>>["rows"][number];

export async function getAdjustment(user: PermissionSubject, id: string) {
  requirePermission(user, "inventory.view");
  const showCost = can(user, "products.view_cost");
  const adjustment = await prisma.stockAdjustment.findUnique({
    where: { id },
    include: {
      location: { select: { name: true } },
      toLocation: { select: { name: true } },
      createdBy: { select: { fullName: true } },
      items: {
        orderBy: { product: { name: "asc" } },
        include: { product: { select: { id: true, sku: true, name: true, unit: true } } },
      },
    },
  });
  if (!adjustment) throw new NotFoundError("Adjustment");
  const items = adjustment.items.map((item) => ({
    ...item,
    unitCost: showCost ? item.unitCost : null,
    totalCost: showCost ? item.quantityChange.times(item.unitCost).toDecimalPlaces(2).toString() : null,
  }));
  const totalCost = showCost ? items.reduce((sum, i) => sum.plus(i.totalCost ?? 0), dec(0)).toFixed(2) : null;
  // The idempotency key is the form's internal token: never sent back.
  const rest: Partial<typeof adjustment> = { ...adjustment };
  delete rest.idempotencyKey;
  return { ...(rest as Omit<typeof adjustment, "idempotencyKey">), items, totalCost };
}
export type AdjustmentDetail = Awaited<ReturnType<typeof getAdjustment>>;
