import "server-only";
import { prisma, type Db } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { Prisma } from "@/generated/prisma/client";
import { AppError, NotFoundError } from "@/lib/errors";
import { can, requirePermission, type PermissionSubject } from "@/lib/permissions";
import { dec, roundMoney, type DecimalInput } from "@/lib/money";
import { normalizePartNumber, searchTokens } from "@/lib/catalog/normalize";
import type { MovementListQuery, OpeningCandidatesQuery, StockListQuery } from "@/lib/validations/inventory";
import { findLedgerMismatches } from "@/repositories/inventory.repository";

/**
 * Reading stock (docs/DATABASE_DESIGN.md §3.6). Changing stock happens only in
 * stock-adjustment.service.ts, purchase.service.ts, purchase-return.service.ts, sale.service.ts and
 * sales-return.service.ts, through the inventory repository.
 *
 * Cost visibility: quantities are shown to everyone with inventory.view; average costs and
 * stock values only to users with products.view_cost. Everything here strips costs otherwise.
 *
 * Status of a product (BUSINESS_RULES STK-08), judged on the sellable location only:
 *   out of stock: quantity 0;  low: 0 < quantity ≤ reorder level;  otherwise in stock.
 */

export type StockLocation = { id: string; code: string; name: string };
export type StockLocations = { main: StockLocation; damaged: StockLocation };

/** The default branch's sellable location (MAIN) and its damaged-goods location. */
export async function getStockLocations(db: Db = prisma): Promise<StockLocations> {
  const locations = await db.inventoryLocation.findMany({
    where: { isActive: true, branch: { isDefault: true }, OR: [{ type: "SELLABLE", isDefault: true }, { type: "DAMAGED" }] },
    select: { id: true, code: true, name: true, type: true },
    orderBy: { createdAt: "asc" },
  });
  const main = locations.find((l) => l.type === "SELLABLE");
  const damaged = locations.find((l) => l.type === "DAMAGED");
  if (!main || !damaged) {
    throw new AppError(500, "LOCATIONS_MISSING", "Stock locations are not set up. Run the database seed (npm run db:seed).");
  }
  return { main: { id: main.id, code: main.code, name: main.name }, damaged: { id: damaged.id, code: damaged.code, name: damaged.name } };
}

export type StockStatus = "out" | "low" | "ok";

export function stockStatus(quantity: DecimalInput, reorderLevel: DecimalInput): StockStatus {
  const q = dec(quantity);
  if (q.lte(0)) return "out";
  return q.lte(dec(reorderLevel)) ? "low" : "ok";
}

/** Raw SQL returns numeric as text with trailing zeros ("4.000"); normalise like Prisma's Decimal ("4"). */
const num = (value: string) => dec(value).toString();

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Same matching as the product search: every word must match name, SKU, brand or any part number.
 * With `vehicles`, a word may also match a vehicle the part fits (make, model, chassis code,
 * engine code, or a year such as 2012), so "axio 2012 brake pad" finds the right pads at the till.
 * Expects the product as `p` and its brand as `b` (LEFT JOIN brand b).
 */
export function productSearchSql(q: string | undefined, opts: { vehicles?: boolean } = {}): Prisma.Sql[] {
  return searchTokens(q).map((token) => {
    const like = `%${escapeLike(token)}%`;
    const parts = [Prisma.sql`p.name ILIKE ${like}`, Prisma.sql`p.sku LIKE ${like.toUpperCase()}`, Prisma.sql`b.name ILIKE ${like}`];
    const partNo = normalizePartNumber(token);
    if (partNo) {
      const partLike = `%${escapeLike(partNo)}%`;
      parts.push(
        Prisma.sql`p.mpn_normalized LIKE ${partLike}`,
        Prisma.sql`EXISTS (SELECT 1 FROM product_part_number pn WHERE pn.product_id = p.id AND pn.normalized LIKE ${partLike})`,
      );
    }
    if (opts.vehicles) {
      const vehicle = [Prisma.sql`mk.name ILIKE ${like}`, Prisma.sql`vm.name ILIKE ${like}`, Prisma.sql`v.chassis_code ILIKE ${like}`, Prisma.sql`e.code ILIKE ${like}`];
      if (/^(19|20)\d{2}$/.test(token)) {
        const year = Number(token);
        vehicle.push(Prisma.sql`(v.year_from <= ${year} AND coalesce(v.year_to, 9999) >= ${year})`);
      }
      parts.push(Prisma.sql`EXISTS (
        SELECT 1 FROM vehicle_compatibility vc
          JOIN vehicle v ON v.id = vc.vehicle_id
          JOIN vehicle_model vm ON vm.id = v.model_id
          JOIN vehicle_make mk ON mk.id = vm.make_id
          LEFT JOIN vehicle_engine e ON e.id = v.engine_id
         WHERE vc.product_id = p.id AND (${Prisma.join(vehicle, " OR ")}))`);
    }
    return Prisma.sql`(${Prisma.join(parts, " OR ")})`;
  });
}

const searchSql = (q: string | undefined) => productSearchSql(q);

async function categoryIds(categoryId: string): Promise<string[]> {
  const children = await prisma.category.findMany({ where: { parentId: categoryId }, select: { id: true } });
  return [categoryId, ...children.map((c) => c.id)];
}

const MAIN_QTY = Prisma.sql`coalesce(m.quantity, 0)`;

function stockFilterSql(filter: StockListQuery["stock"]): Prisma.Sql | null {
  switch (filter) {
    case "in_stock":
      return Prisma.sql`${MAIN_QTY} > 0`;
    case "low":
      return Prisma.sql`${MAIN_QTY} > 0 AND ${MAIN_QTY} <= p.reorder_level`;
    case "out":
      return Prisma.sql`${MAIN_QTY} <= 0`;
    case "damaged":
      return Prisma.sql`coalesce(d.quantity, 0) > 0`;
    default:
      return null;
  }
}

function stockOrderSql(sort: StockListQuery["sort"], showCost: boolean): Prisma.Sql {
  switch (sort) {
    case "sku":
      return Prisma.sql`p.sku ASC`;
    case "qty_asc":
      return Prisma.sql`${MAIN_QTY} ASC, p.name ASC`;
    case "qty_desc":
      return Prisma.sql`${MAIN_QTY} DESC, p.name ASC`;
    case "value_desc":
      return showCost ? Prisma.sql`coalesce(m.quantity * m.average_cost, 0) DESC, p.name ASC` : Prisma.sql`p.name ASC`;
    default:
      return Prisma.sql`p.name ASC, p.sku ASC`;
  }
}

type StockRowRaw = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  status: "ACTIVE" | "INACTIVE";
  brand: string | null;
  manufacturerPartNumber: string | null;
  thumbPath: string | null;
  reorderLevel: string;
  mainQuantity: string;
  mainAverageCost: string;
  damagedQuantity: string;
  damagedAverageCost: string;
};

export type StockRow = Omit<StockRowRaw, "mainAverageCost" | "damagedAverageCost"> & {
  stockStatus: StockStatus;
  /** Null for users without products.view_cost. */
  mainAverageCost: string | null;
  mainValue: string | null;
  damagedValue: string | null;
};

export async function listStockLevels(user: PermissionSubject, query: StockListQuery) {
  requirePermission(user, "inventory.view");
  const showCost = can(user, "products.view_cost");
  const { main, damaged } = await getStockLocations();

  const conditions: Prisma.Sql[] = [Prisma.sql`p.archived_at IS NULL`, ...searchSql(query.q)];
  if (query.categoryId) conditions.push(Prisma.sql`p.category_id = ANY(${await categoryIds(query.categoryId)}::uuid[])`);
  if (query.brandId) conditions.push(Prisma.sql`p.brand_id = ${query.brandId}::uuid`);
  const stockFilter = stockFilterSql(query.stock);
  if (stockFilter) conditions.push(stockFilter);

  const from = Prisma.sql`
    FROM product p
    LEFT JOIN brand b ON b.id = p.brand_id
    LEFT JOIN inventory_level m ON m.product_id = p.id AND m.location_id = ${main.id}::uuid
    LEFT JOIN inventory_level d ON d.product_id = p.id AND d.location_id = ${damaged.id}::uuid
    WHERE ${Prisma.join(conditions, " AND ")}`;

  const [rows, countRows] = await Promise.all([
    prisma.$queryRaw<StockRowRaw[]>`
      SELECT p.id::text AS id, p.sku, p.name, p.unit, p.status::text AS status, b.name AS brand,
             p.manufacturer_part_number AS "manufacturerPartNumber",
             (SELECT i.thumb_path FROM product_image i WHERE i.product_id = p.id ORDER BY i.sort_order, i.created_at LIMIT 1) AS "thumbPath",
             p.reorder_level::text AS "reorderLevel",
             ${MAIN_QTY}::text AS "mainQuantity", coalesce(m.average_cost, 0)::text AS "mainAverageCost",
             coalesce(d.quantity, 0)::text AS "damagedQuantity", coalesce(d.average_cost, 0)::text AS "damagedAverageCost"
      ${from}
      ORDER BY ${stockOrderSql(query.sort, showCost)}, p.id
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
    prisma.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`,
  ]);

  const result: StockRow[] = rows.map((r) => ({
    ...r,
    reorderLevel: num(r.reorderLevel),
    mainQuantity: num(r.mainQuantity),
    damagedQuantity: num(r.damagedQuantity),
    stockStatus: stockStatus(r.mainQuantity, r.reorderLevel),
    mainAverageCost: showCost ? num(r.mainAverageCost) : null,
    mainValue: showCost ? roundMoney(dec(r.mainQuantity).times(r.mainAverageCost)).toFixed(2) : null,
    damagedValue: showCost ? roundMoney(dec(r.damagedQuantity).times(r.damagedAverageCost)).toFixed(2) : null,
  }));
  return { rows: result, total: countRows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize, locations: { main, damaged } };
}

export type StockSummary = {
  outOfStock: number;
  lowStock: number;
  withDamaged: number;
  /** Null without products.view_cost. */
  sellableValue: string | null;
  damagedValue: string | null;
};

/** Counts for the dashboard and the stock page (active products only; values include every product). */
export async function getStockSummary(user: PermissionSubject): Promise<StockSummary> {
  requirePermission(user, "inventory.view");
  const { main, damaged } = await getStockLocations();
  const [row] = await prisma.$queryRaw<{ out: number; low: number; damaged: number; mainValue: string; damagedValue: string }[]>`
    SELECT count(*) FILTER (WHERE p.status = 'ACTIVE' AND ${MAIN_QTY} <= 0)::int AS out,
           count(*) FILTER (WHERE p.status = 'ACTIVE' AND ${MAIN_QTY} > 0 AND ${MAIN_QTY} <= p.reorder_level)::int AS low,
           count(*) FILTER (WHERE coalesce(d.quantity, 0) > 0)::int AS damaged,
           round(coalesce(sum(m.quantity * m.average_cost), 0), 2)::text AS "mainValue",
           round(coalesce(sum(d.quantity * d.average_cost), 0), 2)::text AS "damagedValue"
      FROM product p
      LEFT JOIN inventory_level m ON m.product_id = p.id AND m.location_id = ${main.id}::uuid
      LEFT JOIN inventory_level d ON d.product_id = p.id AND d.location_id = ${damaged.id}::uuid
     WHERE p.archived_at IS NULL`;
  const showCost = can(user, "products.view_cost");
  return {
    outOfStock: row.out,
    lowStock: row.low,
    withDamaged: row.damaged,
    sellableValue: showCost ? row.mainValue : null,
    damagedValue: showCost ? row.damagedValue : null,
  };
}

/** Sellable and damaged quantity per product, for lists that show "in stock" next to products. */
export async function getStockByProduct(productIds: string[]): Promise<Map<string, { main: string; damaged: string }>> {
  const out = new Map<string, { main: string; damaged: string }>();
  if (!productIds.length) return out;
  const { main, damaged } = await getStockLocations();
  const levels = await prisma.inventoryLevel.findMany({
    where: { productId: { in: productIds }, locationId: { in: [main.id, damaged.id] } },
    select: { productId: true, locationId: true, quantity: true },
  });
  for (const id of productIds) out.set(id, { main: "0", damaged: "0" });
  for (const l of levels) {
    const entry = out.get(l.productId)!;
    if (l.locationId === main.id) entry.main = l.quantity.toString();
    else entry.damaged = l.quantity.toString();
  }
  return out;
}

// ── One product ─────────────────────────────────────────────────────────────

export type ProductStockLevel = {
  locationId: string;
  locationName: string;
  locationType: string;
  quantity: string;
  averageCost: string | null;
  value: string | null;
};

export async function getProductStock(user: PermissionSubject, productId: string) {
  requirePermission(user, "inventory.view");
  const showCost = can(user, "products.view_cost");
  const [locations, levels, product, firstMovement] = await Promise.all([
    prisma.inventoryLocation.findMany({ where: { isActive: true, branch: { isDefault: true } }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] }),
    prisma.inventoryLevel.findMany({ where: { productId } }),
    prisma.product.findUnique({ where: { id: productId }, select: { reorderLevel: true } }),
    prisma.stockTransaction.findFirst({ where: { productId }, select: { id: true } }),
  ]);
  if (!product) throw new NotFoundError("Product");
  const byLocation = new Map(levels.map((l) => [l.locationId, l]));
  const rows: ProductStockLevel[] = locations.map((loc) => {
    const level = byLocation.get(loc.id);
    const quantity = level?.quantity ?? dec(0);
    const averageCost = level?.averageCost ?? dec(0);
    return {
      locationId: loc.id,
      locationName: loc.name,
      locationType: loc.type,
      quantity: quantity.toString(),
      averageCost: showCost ? averageCost.toString() : null,
      value: showCost ? roundMoney(dec(quantity).times(averageCost)).toFixed(2) : null,
    };
  });
  const sellable = rows.find((r) => r.locationType === "SELLABLE");
  return {
    levels: rows,
    sellableQuantity: sellable?.quantity ?? "0",
    status: stockStatus(sellable?.quantity ?? 0, product.reorderLevel),
    hasMovements: !!firstMovement,
  };
}

// ── Ledger ──────────────────────────────────────────────────────────────────

const movementSelect = {
  id: true,
  type: true,
  quantityChange: true,
  quantityAfter: true,
  unitCost: true,
  totalCost: true,
  averageCostAfter: true,
  reason: true,
  createdAt: true,
  product: { select: { id: true, sku: true, name: true, unit: true } },
  location: { select: { id: true, name: true } },
  createdBy: { select: { fullName: true } },
  stockAdjustmentItem: { select: { adjustment: { select: { id: true, adjustmentNumber: true, type: true } } } },
  purchaseItem: { select: { purchase: { select: { id: true, purchaseNumber: true } } } },
  purchaseReturnItem: { select: { purchaseReturn: { select: { id: true, returnNumber: true } } } },
  saleItem: { select: { sale: { select: { id: true, invoiceNumber: true } } } },
  salesReturnItem: { select: { salesReturn: { select: { id: true, returnNumber: true } } } },
} satisfies Prisma.StockTransactionSelect;

/** The stock ledger, newest first. With productId it is the product's stock card. */
export async function listMovements(user: PermissionSubject, query: MovementListQuery) {
  requirePermission(user, "inventory.view");
  const showCost = can(user, "products.view_cost");
  const and: Prisma.StockTransactionWhereInput[] = [];
  if (query.type) and.push({ type: query.type });
  if (query.locationId) and.push({ locationId: query.locationId });
  if (query.productId) and.push({ productId: query.productId });
  for (const token of searchTokens(query.q)) {
    and.push({
      product: {
        OR: [{ name: { contains: token, mode: "insensitive" } }, { sku: { contains: token.toUpperCase() } }],
      },
    });
  }
  const where: Prisma.StockTransactionWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.stockTransaction.findMany({
      where,
      select: movementSelect,
      orderBy: { id: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.stockTransaction.count({ where }),
  ]);
  return {
    rows: rows.map(({ stockAdjustmentItem, purchaseItem, purchaseReturnItem, saleItem, salesReturnItem, ...r }) => ({
      ...r,
      unitCost: showCost ? r.unitCost : null,
      totalCost: showCost ? r.totalCost : null,
      averageCostAfter: showCost ? r.averageCostAfter : null,
      adjustment: stockAdjustmentItem?.adjustment ?? null,
      /** The document behind the movement, for a link. */
      document: stockAdjustmentItem
        ? { href: `/inventory/adjustments/${stockAdjustmentItem.adjustment.id}`, number: stockAdjustmentItem.adjustment.adjustmentNumber }
        : purchaseItem
          ? { href: `/purchases/${purchaseItem.purchase.id}`, number: purchaseItem.purchase.purchaseNumber }
          : purchaseReturnItem
            ? { href: `/purchases/returns/${purchaseReturnItem.purchaseReturn.id}`, number: purchaseReturnItem.purchaseReturn.returnNumber }
            : saleItem
              ? { href: `/sales/${saleItem.sale.id}`, number: saleItem.sale.invoiceNumber }
              : salesReturnItem
                ? { href: `/sales/returns/${salesReturnItem.salesReturn.id}`, number: salesReturnItem.salesReturn.returnNumber }
                : null,
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
export type MovementRow = Awaited<ReturnType<typeof listMovements>>["rows"][number];

// ── Pickers ─────────────────────────────────────────────────────────────────

export type StockLookupRow = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  brand: string | null;
  allowFractionalQty: boolean;
  status: "ACTIVE" | "INACTIVE";
  mainQuantity: string;
  damagedQuantity: string;
  hasMovements: boolean;
  /** Suggested cost for stock coming in: the current average, else the reference purchase price. Null without products.view_cost. */
  suggestedCost: string | null;
};

/** Products for the adjustment form: search by words, or load given ids. Archived products are excluded. */
export async function lookupStockProducts(user: PermissionSubject, args: { q?: string; ids: string[] }): Promise<StockLookupRow[]> {
  requirePermission(user, "inventory.view");
  return lookupProducts(user, args, "average");
}

/**
 * Products for the purchase form. The suggested cost is the last purchase price (never the average
 * cost), and only for users who may see costs.
 */
export async function lookupPurchaseProducts(user: PermissionSubject, args: { q?: string; ids: string[] }): Promise<StockLookupRow[]> {
  requirePermission(user, "purchases.manage");
  return lookupProducts(user, args, "purchase_price");
}

async function lookupProducts(user: PermissionSubject, { q, ids }: { q?: string; ids: string[] }, costSource: "average" | "purchase_price"): Promise<StockLookupRow[]> {
  if (!ids.length && !searchTokens(q).length) return [];
  const showCost = can(user, "products.view_cost");
  const { main, damaged } = await getStockLocations();
  const conditions = [Prisma.sql`p.archived_at IS NULL`];
  if (ids.length) conditions.push(Prisma.sql`p.id = ANY(${ids}::uuid[])`);
  else conditions.push(...searchSql(q));
  const rows = await prisma.$queryRaw<(Omit<StockLookupRow, "suggestedCost"> & { mainAverageCost: string | null; purchasePrice: string | null })[]>`
    SELECT p.id::text AS id, p.sku, p.name, p.unit, b.name AS brand, p.allow_fractional_qty AS "allowFractionalQty", p.status::text AS status,
           coalesce(m.quantity, 0)::text AS "mainQuantity", coalesce(d.quantity, 0)::text AS "damagedQuantity",
           EXISTS (SELECT 1 FROM stock_transaction t WHERE t.product_id = p.id) AS "hasMovements",
           m.average_cost::text AS "mainAverageCost", p.purchase_price::text AS "purchasePrice"
      FROM product p
      LEFT JOIN brand b ON b.id = p.brand_id
      LEFT JOIN inventory_level m ON m.product_id = p.id AND m.location_id = ${main.id}::uuid
      LEFT JOIN inventory_level d ON d.product_id = p.id AND d.location_id = ${damaged.id}::uuid
     WHERE ${Prisma.join(conditions, " AND ")}
     ORDER BY p.name, p.sku
     LIMIT ${ids.length ? ids.length : 20}`;
  return rows.map(({ mainAverageCost, purchasePrice, ...r }) => {
    const suggested = costSource === "average" ? (mainAverageCost ?? purchasePrice) : purchasePrice;
    return {
      ...r,
      mainQuantity: num(r.mainQuantity),
      damagedQuantity: num(r.damagedQuantity),
      suggestedCost: showCost && suggested !== null ? num(suggested) : null,
    };
  });
}

/** Products that never had a stock movement: the list for entering opening stock. */
export async function listOpeningCandidates(user: PermissionSubject, query: OpeningCandidatesQuery) {
  requirePermission(user, "inventory.adjust");
  const showCost = can(user, "products.view_cost");
  const conditions = [
    Prisma.sql`p.archived_at IS NULL`,
    Prisma.sql`NOT EXISTS (SELECT 1 FROM stock_transaction t WHERE t.product_id = p.id)`,
    ...searchSql(query.q),
  ];
  if (query.categoryId) conditions.push(Prisma.sql`p.category_id = ANY(${await categoryIds(query.categoryId)}::uuid[])`);
  if (query.brandId) conditions.push(Prisma.sql`p.brand_id = ${query.brandId}::uuid`);
  const from = Prisma.sql`FROM product p LEFT JOIN brand b ON b.id = p.brand_id WHERE ${Prisma.join(conditions, " AND ")}`;
  const [rows, countRows] = await Promise.all([
    prisma.$queryRaw<{ id: string; sku: string; name: string; unit: string; brand: string | null; allowFractionalQty: boolean; purchasePrice: string | null }[]>`
      SELECT p.id::text AS id, p.sku, p.name, p.unit, b.name AS brand, p.allow_fractional_qty AS "allowFractionalQty",
             p.purchase_price::text AS "purchasePrice"
      ${from}
      ORDER BY p.name, p.sku, p.id
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
    prisma.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`,
  ]);
  return {
    rows: rows.map((r) => ({ ...r, purchasePrice: showCost && r.purchasePrice !== null ? num(r.purchasePrice) : null })),
    total: countRows[0]?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

// ── Health check ────────────────────────────────────────────────────────────

/** Compare every stock level with its ledger. Owners and stock staff can run it on demand. */
export async function checkStockLedger(user: PermissionSubject) {
  requirePermission(user, "inventory.adjust");
  const mismatches = await findLedgerMismatches(prisma);
  if (!mismatches.length) return { ok: true as const, mismatches: [] };
  const products = await prisma.product.findMany({
    where: { id: { in: [...new Set(mismatches.map((m) => m.productId))] } },
    select: { id: true, sku: true, name: true },
  });
  const names = new Map(products.map((p) => [p.id, `${p.sku} ${p.name}`]));
  const showCost = can(user, "products.view_cost");
  logger.error("inventory.ledger_mismatch", { count: mismatches.length, mismatches: mismatches.slice(0, 20) });
  return {
    ok: false as const,
    mismatches: mismatches.map((m) => ({
      ...m,
      levelAverageCost: showCost ? m.levelAverageCost : null,
      lastAverageCostAfter: showCost ? m.lastAverageCostAfter : null,
      product: names.get(m.productId) ?? m.productId,
    })),
  };
}
