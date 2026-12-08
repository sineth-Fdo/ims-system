import "server-only";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { dec } from "@/lib/money";
import { addDays, formatDateOnly, parseDateOnly } from "@/lib/dates";
import { periodBounds } from "@/lib/reports/period";
import { percentOf, totalsOf, type ReportCell, type ReportColumn, type ReportRow, type ReportStat } from "@/lib/reports/table";
import { STOCK_LOCATION_FILTERS, type StockLocationFilter } from "@/lib/reports/catalog";
import { getStockLocations, productSearchSql } from "@/services/inventory.service";
import { money, qty, REPORT_ROW_LIMIT, type ReportBody, type ReportScope } from "./report-support";

/**
 * Stock reports, all read from the stock ledger and the levels it keeps (STK-01 … STK-03).
 * Values are quantity × weighted average cost (RPT-01), rounded per product and location.
 */

const searchAnd = (q?: string) => {
  const search = productSearchSql(q);
  return search.length ? Prisma.sql`AND ${Prisma.join(search, " AND ")}` : Prisma.empty;
};
const truncatedNote = (n: number) => (n > REPORT_ROW_LIMIT ? [`Only the first ${REPORT_ROW_LIMIT.toLocaleString("en-US")} products are included.`] : []);
const categoryLabel = Prisma.sql`CASE WHEN pc.id IS NULL THEN c.name ELSE pc.name || ' › ' || c.name END`;

// ── Valuation ───────────────────────────────────────────────────────────────

type ValuationRow = {
  id: string;
  sku: string;
  name: string;
  brand: string | null;
  category: string | null;
  sellingPrice: string;
  sellableQty: string;
  sellableValue: string;
  damagedQty: string;
  damagedValue: string;
};

/**
 * Stock value per product. Today: the current levels. A past date: each product's last ledger row
 * at every location before the end of that day (quantity and average cost right after it), which
 * is exactly what the levels were then, because the ledger is append-only.
 */
export async function stockValuation(asOfEnd: Date | null, q?: string): Promise<ValuationRow[]> {
  const levels = asOfEnd
    ? Prisma.sql`SELECT DISTINCT ON (product_id, location_id) product_id, location_id, quantity_after AS quantity, average_cost_after AS average_cost
                   FROM stock_transaction WHERE created_at < ${asOfEnd}
                  ORDER BY product_id, location_id, id DESC`
    : Prisma.sql`SELECT product_id, location_id, quantity, average_cost FROM inventory_level`;
  return prisma.$queryRaw<ValuationRow[]>`
    WITH lv AS (${levels}),
    v AS (
      SELECT lv.product_id,
             coalesce(sum(lv.quantity) FILTER (WHERE l.type <> 'DAMAGED'), 0) AS sellable_qty,
             coalesce(sum(round(lv.quantity * lv.average_cost, 2)) FILTER (WHERE l.type <> 'DAMAGED'), 0) AS sellable_value,
             coalesce(sum(lv.quantity) FILTER (WHERE l.type = 'DAMAGED'), 0) AS damaged_qty,
             coalesce(sum(round(lv.quantity * lv.average_cost, 2)) FILTER (WHERE l.type = 'DAMAGED'), 0) AS damaged_value
        FROM lv JOIN inventory_location l ON l.id = lv.location_id
       WHERE lv.quantity > 0
       GROUP BY lv.product_id
    )
    SELECT p.id::text, p.sku, p.name, b.name AS brand, ${categoryLabel} AS category, p.selling_price::text AS "sellingPrice",
           v.sellable_qty::text AS "sellableQty", v.sellable_value::text AS "sellableValue",
           v.damaged_qty::text AS "damagedQty", v.damaged_value::text AS "damagedValue"
      FROM v JOIN product p ON p.id = v.product_id
      LEFT JOIN brand b ON b.id = p.brand_id
      LEFT JOIN category c ON c.id = p.category_id
      LEFT JOIN category pc ON pc.id = c.parent_id
     WHERE TRUE ${searchAnd(q)}
     ORDER BY v.sellable_value + v.damaged_value DESC, p.name
     LIMIT ${REPORT_ROW_LIMIT + 1}`;
}

export async function stockValuationReport(scope: ReportScope): Promise<ReportBody> {
  const asOf = scope.query.asOf && scope.query.asOf < scope.today ? scope.query.asOf : scope.today;
  const historic = asOf < scope.today;
  const rows = await stockValuation(historic ? periodBounds({ from: asOf, to: asOf }, scope.timeZone).end : null, scope.query.q);
  const list = rows.slice(0, REPORT_ROW_LIMIT);
  const grand = list.reduce((s, r) => s.plus(dec(r.sellableValue)).plus(dec(r.damagedValue)), dec(0));
  const columns: ReportColumn[] = [
    { key: "product", label: "Product", type: "text" },
    { key: "brand", label: "Brand", type: "text", secondary: true },
    { key: "category", label: "Category", type: "text", secondary: true },
    { key: "sellableQty", label: "On hand", type: "qty", hint: "Sellable stock" },
    { key: "unitCost", label: "Average cost", type: "money", hint: "Value ÷ quantity on hand" },
    { key: "sellableValue", label: "Stock value", type: "money", total: true },
    { key: "damagedQty", label: "Damaged", type: "qty", secondary: true },
    { key: "damagedValue", label: "Damaged value", type: "money", total: true, secondary: true },
    { key: "totalValue", label: "Total value", type: "money", total: true },
    { key: "share", label: "Share", type: "percent", secondary: true, hint: "Of the total stock value" },
    ...(historic ? [] : [{ key: "retailValue", label: "Retail value", type: "money", total: true, secondary: true, hint: "On hand × today's selling price" } as ReportColumn]),
  ];
  const tableRows: ReportRow[] = list.map((r) => {
    const total = dec(r.sellableValue).plus(dec(r.damagedValue));
    return {
      id: r.id,
      detail: r.sku,
      cells: {
        product: r.name,
        brand: r.brand,
        category: r.category,
        sellableQty: qty(r.sellableQty),
        unitCost: dec(r.sellableQty).gt(0) ? dec(r.sellableValue).div(dec(r.sellableQty)).toFixed(2) : null,
        sellableValue: money(r.sellableValue),
        damagedQty: qty(r.damagedQty),
        damagedValue: money(r.damagedValue),
        totalValue: total.toFixed(2),
        share: percentOf(total, grand),
        ...((historic ? {} : { retailValue: dec(r.sellableQty).times(dec(r.sellingPrice)).toDecimalPlaces(2).toFixed(2) }) as Record<string, ReportCell>),
      },
      links: { product: `/products/${r.id}` },
    };
  });
  const totals = totalsOf(columns, tableRows, { key: "product", text: "Total" });
  const stats: ReportStat[] = [
    { label: "Stock value", value: totals.sellableValue, type: "money", hint: "Sellable stock at average cost" },
    { label: "Damaged stock value", value: totals.damagedValue, type: "money" },
    { label: "Total stock value", value: totals.totalValue, type: "money" },
    { label: "Products in stock", value: list.filter((r) => dec(r.sellableQty).gt(0)).length, type: "int" },
  ];
  if (!historic) stats.push({ label: "Retail value", value: totals.retailValue, type: "money", hint: "Sellable stock at today's selling prices" });
  return {
    stats,
    chart: null,
    table: { columns, rows: tableRows, totals, detailLabel: "SKU", defaultSort: { key: "totalValue", dir: "desc" }, emptyMessage: scope.query.q ? "No stocked products match the search." : "There was no stock on this date." },
    notes: [
      "Value = quantity × weighted average cost (purchase cost with charges shared out), rounded per product and location.",
      historic
        ? `Rebuilt from the stock ledger as it stood at the end of ${formatDateOnly(asOf)}. Product names, brands and categories are today's.`
        : "Today's stock levels. Retail value uses today's selling prices.",
      ...truncatedNote(rows.length),
    ],
    periodLabel: `As of ${formatDateOnly(asOf)}${historic ? "" : " (today)"}`,
    filters: scope.query.q ? [`Search: ${scope.query.q}`] : [],
  };
}

// ── Movement ────────────────────────────────────────────────────────────────

type MovementRow = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  opening: string;
  purchased: string;
  sold: string;
  customerReturns: string;
  supplierReturns: string;
  adjusted: string;
  moved: string;
  closing: string;
  moves: number;
};

/** Per product: quantity before the period, every kind of movement during it, and after it. */
export async function stockMovement(start: Date, end: Date, locationIds: string[] | null, q?: string): Promise<MovementRow[]> {
  const where = locationIds ? Prisma.sql`AND t.location_id IN (${Prisma.join(locationIds.map((id) => Prisma.sql`${id}::uuid`))})` : Prisma.empty;
  const inPeriod = Prisma.sql`t.created_at >= ${start}`;
  return prisma.$queryRaw<MovementRow[]>`
    WITH m AS (
      SELECT t.product_id,
             coalesce(sum(t.quantity_change) FILTER (WHERE t.created_at < ${start}), 0) AS opening,
             coalesce(sum(t.quantity_change) FILTER (WHERE ${inPeriod} AND t.type = 'PURCHASE_RECEIPT'), 0) AS purchased,
             -coalesce(sum(t.quantity_change) FILTER (WHERE ${inPeriod} AND t.type IN ('SALE', 'SALE_VOID')), 0) AS sold,
             coalesce(sum(t.quantity_change) FILTER (WHERE ${inPeriod} AND t.type = 'SALE_RETURN'), 0) AS customer_returns,
             -coalesce(sum(t.quantity_change) FILTER (WHERE ${inPeriod} AND t.type = 'PURCHASE_RETURN'), 0) AS supplier_returns,
             coalesce(sum(t.quantity_change) FILTER (WHERE ${inPeriod} AND t.type IN ('OPENING', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'WRITE_OFF')), 0) AS adjusted,
             coalesce(sum(t.quantity_change) FILTER (WHERE ${inPeriod} AND t.type IN ('DAMAGE_IN', 'DAMAGE_OUT', 'TRANSFER_IN', 'TRANSFER_OUT')), 0) AS moved,
             sum(t.quantity_change) AS closing,
             count(*) FILTER (WHERE ${inPeriod})::int AS moves
        FROM stock_transaction t
       WHERE t.created_at < ${end} ${where}
       GROUP BY t.product_id
      HAVING count(*) FILTER (WHERE ${inPeriod}) > 0
    )
    SELECT p.id::text, p.sku, p.name, p.unit,
           m.opening::text, m.purchased::text, m.sold::text, m.customer_returns::text AS "customerReturns",
           m.supplier_returns::text AS "supplierReturns", m.adjusted::text, m.moved::text, m.closing::text, m.moves
      FROM m JOIN product p ON p.id = m.product_id
      LEFT JOIN brand b ON b.id = p.brand_id
     WHERE TRUE ${searchAnd(q)}
     ORDER BY m.moves DESC, p.name
     LIMIT ${REPORT_ROW_LIMIT + 1}`;
}

export async function stockMovementReport(scope: ReportScope): Promise<ReportBody> {
  const filter = (scope.query.location ?? "main") as StockLocationFilter;
  const { main, damaged } = await getStockLocations();
  const ids = filter === "all" ? null : [filter === "damaged" ? damaged.id : main.id];
  const rows = await stockMovement(scope.start, scope.end, ids, scope.query.q);
  const list = rows.slice(0, REPORT_ROW_LIMIT);
  const columns: ReportColumn[] = [
    { key: "product", label: "Product", type: "text" },
    { key: "unit", label: "Unit", type: "text", secondary: true },
    { key: "opening", label: "Opening", type: "qty", hint: "Quantity at the start of the period" },
    { key: "purchased", label: "Purchased", type: "qty", hint: "Goods received from suppliers" },
    { key: "sold", label: "Sold", type: "qty", hint: "Sold, less voided sales" },
    { key: "customerReturns", label: "Customer returns", type: "qty", secondary: true },
    { key: "supplierReturns", label: "Returned to suppliers", type: "qty", secondary: true },
    { key: "adjusted", label: "Adjusted", type: "qty", hint: "Opening stock, counts, found, missing and write-offs (+ in, − out)" },
    ...(filter === "all" ? [] : [{ key: "moved", label: "Damage moves", type: "qty", secondary: true, hint: "Moved between the shop floor and damaged stock (+ in, − out)" } as ReportColumn]),
    { key: "closing", label: "Closing", type: "qty", hint: "Quantity at the end of the period" },
    { key: "moves", label: "Movements", type: "int", total: true, secondary: true },
  ];
  const tableRows: ReportRow[] = list.map((r) => ({
    id: r.id,
    detail: r.sku,
    cells: {
      product: r.name,
      unit: r.unit,
      opening: qty(r.opening),
      purchased: qty(r.purchased),
      sold: qty(r.sold),
      customerReturns: qty(r.customerReturns),
      supplierReturns: qty(r.supplierReturns),
      adjusted: qty(r.adjusted),
      ...((filter === "all" ? {} : { moved: qty(r.moved) }) as Record<string, ReportCell>),
      closing: qty(r.closing),
      moves: r.moves,
    },
    links: { product: `/inventory/movements?productId=${r.id}` },
  }));
  const locationName = STOCK_LOCATION_FILTERS.find((l) => l.value === filter)!.label;
  return {
    stats: [
      { label: "Products that moved", value: list.length, type: "int" },
      { label: "Movements", value: list.reduce((s, r) => s + r.moves, 0), type: "int" },
      { label: "Products sold", value: list.filter((r) => dec(r.sold).gt(0)).length, type: "int" },
      { label: "Products received", value: list.filter((r) => dec(r.purchased).gt(0)).length, type: "int" },
    ],
    chart: null,
    table: {
      columns,
      rows: tableRows,
      totals: totalsOf(columns, tableRows, { key: "product", text: "Total" }),
      detailLabel: "SKU",
      defaultSort: { key: "moves", dir: "desc" },
      emptyMessage: scope.query.q ? "No products that moved match the search." : "No stock moved in this period.",
    },
    notes: [
      "Opening + purchased − sold + customer returns − returned to suppliers + adjusted (+ damage moves) = closing.",
      "Only products with at least one movement in the period are listed. Quantities are in each product's unit.",
      ...truncatedNote(rows.length),
    ],
    filters: [`Location: ${locationName}`, ...(scope.query.q ? [`Search: ${scope.query.q}`] : [])],
  };
}

// ── Damaged stock ───────────────────────────────────────────────────────────

export async function damagedStockReport(scope: ReportScope): Promise<ReportBody> {
  const { damaged } = await getStockLocations();
  const rows = await prisma.$queryRaw<
    { id: string; sku: string; name: string; onHand: string; value: string; movedIn: string; returnedDamaged: string; writtenOff: string; writtenOffValue: string; sentBack: string; lastDamaged: string | null }[]
  >`
    WITH cur AS (
      SELECT product_id, quantity, round(quantity * average_cost, 2) AS value FROM inventory_level WHERE location_id = ${damaged.id}::uuid
    ), mv AS (
      SELECT product_id,
             coalesce(sum(quantity_change) FILTER (WHERE type = 'DAMAGE_IN'), 0) AS moved_in,
             coalesce(sum(quantity_change) FILTER (WHERE type = 'SALE_RETURN'), 0) AS returned_damaged,
             -coalesce(sum(quantity_change) FILTER (WHERE type = 'WRITE_OFF'), 0) AS written_off,
             -coalesce(sum(total_cost) FILTER (WHERE type = 'WRITE_OFF'), 0) AS written_off_value,
             -coalesce(sum(quantity_change) FILTER (WHERE type = 'PURCHASE_RETURN'), 0) AS sent_back
        FROM stock_transaction
       WHERE location_id = ${damaged.id}::uuid AND created_at >= ${scope.start} AND created_at < ${scope.end}
       GROUP BY product_id
    ), last AS (
      SELECT product_id, max(created_at) AS at FROM stock_transaction
       WHERE location_id = ${damaged.id}::uuid AND quantity_change > 0 GROUP BY product_id
    )
    SELECT p.id::text, p.sku, p.name,
           coalesce(cur.quantity, 0)::text AS "onHand", coalesce(cur.value, 0)::text AS value,
           coalesce(mv.moved_in, 0)::text AS "movedIn", coalesce(mv.returned_damaged, 0)::text AS "returnedDamaged",
           coalesce(mv.written_off, 0)::text AS "writtenOff", coalesce(mv.written_off_value, 0)::text AS "writtenOffValue",
           coalesce(mv.sent_back, 0)::text AS "sentBack",
           to_char(last.at AT TIME ZONE ${scope.timeZone}, 'YYYY-MM-DD') AS "lastDamaged"
      FROM product p
      LEFT JOIN cur ON cur.product_id = p.id
      LEFT JOIN mv ON mv.product_id = p.id
      LEFT JOIN last ON last.product_id = p.id
      LEFT JOIN brand b ON b.id = p.brand_id
     WHERE (coalesce(cur.quantity, 0) > 0 OR mv.product_id IS NOT NULL) ${searchAnd(scope.query.q)}
     ORDER BY coalesce(cur.value, 0) DESC, p.name
     LIMIT ${REPORT_ROW_LIMIT + 1}`;
  const list = rows.slice(0, REPORT_ROW_LIMIT);
  const columns: ReportColumn[] = [
    { key: "product", label: "Product", type: "text" },
    { key: "onHand", label: "Damaged now", type: "qty" },
    ...(scope.showCost ? [{ key: "value", label: "Value now", type: "money", total: true } as ReportColumn] : []),
    { key: "movedIn", label: "Moved to damaged", type: "qty", hint: "From the shop floor, in the period" },
    { key: "returnedDamaged", label: "Returned damaged", type: "qty", hint: "Customer returns marked damaged, in the period" },
    { key: "writtenOff", label: "Written off", type: "qty", hint: "Thrown away, in the period" },
    ...(scope.showCost ? [{ key: "writtenOffValue", label: "Written-off value", type: "money", total: true } as ReportColumn] : []),
    { key: "sentBack", label: "Returned to suppliers", type: "qty", secondary: true, hint: "From damaged stock, in the period" },
    { key: "lastDamaged", label: "Last damaged", type: "date", secondary: true },
  ];
  const tableRows: ReportRow[] = list.map((r) => ({
    id: r.id,
    detail: r.sku,
    cells: {
      product: r.name,
      onHand: qty(r.onHand),
      ...((scope.showCost ? { value: money(r.value), writtenOffValue: money(r.writtenOffValue) } : {}) as Record<string, ReportCell>),
      movedIn: qty(r.movedIn),
      returnedDamaged: qty(r.returnedDamaged),
      writtenOff: qty(r.writtenOff),
      sentBack: qty(r.sentBack),
      lastDamaged: r.lastDamaged,
    },
    links: { product: `/inventory/movements?productId=${r.id}&locationId=${damaged.id}` },
  }));
  const totals = totalsOf(columns, tableRows, { key: "product", text: "Total" });
  const stats: ReportStat[] = [
    { label: "Products with damaged stock", value: list.filter((r) => dec(r.onHand).gt(0)).length, type: "int" },
    { label: "Damaged in the period", value: list.filter((r) => dec(r.movedIn).plus(dec(r.returnedDamaged)).gt(0)).length, type: "int", hint: "Products moved to damaged or returned damaged" },
    { label: "Written off in the period", value: list.filter((r) => dec(r.writtenOff).gt(0)).length, type: "int", hint: "Products" },
  ];
  if (scope.showCost) {
    stats.unshift({ label: "Damaged stock value", value: totals.value, type: "money", hint: "At average cost, today" });
    stats.push({ label: "Written-off value", value: totals.writtenOffValue, type: "money", alert: dec(totals.writtenOffValue as string).gt(0), hint: "A loss in the profit report" });
  }
  return {
    stats,
    chart: null,
    table: { columns, rows: tableRows, totals, detailLabel: "SKU", defaultSort: { key: scope.showCost ? "value" : "onHand", dir: "desc" }, emptyMessage: "No damaged stock, and nothing was damaged in this period." },
    notes: [
      "Damaged stock is kept apart from the shop floor and can't be sold. It is either returned to the supplier or written off.",
      "\"Damaged now\" is today's quantity; the other columns cover the period.",
      ...truncatedNote(rows.length),
    ],
    filters: scope.query.q ? [`Search: ${scope.query.q}`] : [],
  };
}

// ── Slow-moving stock ───────────────────────────────────────────────────────

export async function slowMovingReport(scope: ReportScope): Promise<ReportBody> {
  const days = scope.query.days ?? 90;
  // "Not sold in the last N days" = no sale since the start of the shop day N−1 days before today.
  const windowStart = addDays(scope.today, -(days - 1));
  const cutoff = periodBounds({ from: windowStart, to: windowStart }, scope.timeZone).start;
  const rows = await prisma.$queryRaw<
    { id: string; sku: string; name: string; brand: string | null; sellingPrice: string; onHand: string; value: string; lastSold: string | null; firstIn: string; lastReceived: string | null }[]
  >`
    WITH stock AS (
      SELECT il.product_id, sum(il.quantity) AS qty, sum(round(il.quantity * il.average_cost, 2)) AS value
        FROM inventory_level il JOIN inventory_location l ON l.id = il.location_id
       WHERE l.type <> 'DAMAGED'
       GROUP BY il.product_id HAVING sum(il.quantity) > 0
    ), last_sale AS (
      SELECT si.product_id, max(s.sold_at) AS at FROM sale_item si JOIN sale s ON s.id = si.sale_id
       WHERE s.status = 'COMPLETED' GROUP BY si.product_id
    ), stock_in AS (
      SELECT product_id, min(created_at) AS first_at, max(created_at) FILTER (WHERE type = 'PURCHASE_RECEIPT') AS last_received
        FROM stock_transaction WHERE type IN ('OPENING', 'PURCHASE_RECEIPT', 'ADJUSTMENT_IN') GROUP BY product_id
    )
    SELECT p.id::text, p.sku, p.name, b.name AS brand, p.selling_price::text AS "sellingPrice",
           stock.qty::text AS "onHand", stock.value::text AS value,
           to_char(ls.at AT TIME ZONE ${scope.timeZone}, 'YYYY-MM-DD') AS "lastSold",
           to_char(coalesce(si.first_at, p.created_at) AT TIME ZONE ${scope.timeZone}, 'YYYY-MM-DD') AS "firstIn",
           to_char(si.last_received AT TIME ZONE ${scope.timeZone}, 'YYYY-MM-DD') AS "lastReceived"
      FROM stock JOIN product p ON p.id = stock.product_id
      LEFT JOIN last_sale ls ON ls.product_id = p.id
      LEFT JOIN stock_in si ON si.product_id = p.id
      LEFT JOIN brand b ON b.id = p.brand_id
     WHERE p.archived_at IS NULL
       AND (ls.at IS NULL OR ls.at < ${cutoff})
       AND coalesce(si.first_at, p.created_at) < ${cutoff}
       ${searchAnd(scope.query.q)}
     ORDER BY stock.value DESC, p.name
     LIMIT ${REPORT_ROW_LIMIT + 1}`;
  const list = rows.slice(0, REPORT_ROW_LIMIT);
  const idle = (r: (typeof list)[number]) =>
    Math.round((parseDateOnly(scope.today).getTime() - parseDateOnly(r.lastSold ?? r.firstIn).getTime()) / 86_400_000);
  const [{ total }] = scope.showCost
    ? await prisma.$queryRaw<{ total: string }[]>`
        SELECT coalesce(sum(round(il.quantity * il.average_cost, 2)), 0)::text AS total
          FROM inventory_level il JOIN inventory_location l ON l.id = il.location_id WHERE l.type <> 'DAMAGED' AND il.quantity > 0`
    : [{ total: "0" }];
  const columns: ReportColumn[] = [
    { key: "product", label: "Product", type: "text" },
    { key: "brand", label: "Brand", type: "text", secondary: true },
    { key: "onHand", label: "On hand", type: "qty" },
    ...(scope.showCost ? [{ key: "value", label: "Stock value", type: "money", total: true } as ReportColumn] : []),
    { key: "lastSold", label: "Last sold", type: "date" },
    { key: "idleDays", label: "Days without a sale", type: "int", hint: "Since the last sale, or since it came into stock if never sold" },
    { key: "lastReceived", label: "Last received", type: "date", secondary: true },
    { key: "sellingPrice", label: "Selling price", type: "money", secondary: true },
  ];
  const tableRows: ReportRow[] = list.map((r) => ({
    id: r.id,
    detail: r.sku,
    cells: {
      product: r.name,
      brand: r.brand,
      onHand: qty(r.onHand),
      ...((scope.showCost ? { value: money(r.value) } : {}) as Record<string, ReportCell>),
      lastSold: r.lastSold,
      idleDays: idle(r),
      lastReceived: r.lastReceived,
      sellingPrice: money(r.sellingPrice),
    },
    display: r.lastSold ? undefined : { lastSold: "Never" },
    links: { product: `/products/${r.id}` },
  }));
  const totals = totalsOf(columns, tableRows, { key: "product", text: "Total" });
  const stats: ReportStat[] = [
    { label: "Slow-moving products", value: list.length, type: "int", hint: `No sale in the last ${days} days` },
    { label: "Never sold", value: list.filter((r) => !r.lastSold).length, type: "int" },
  ];
  if (scope.showCost) {
    stats.unshift(
      { label: "Value tied up", value: totals.value, type: "money", hint: "At average cost" },
      { label: "Share of stock value", value: percentOf(dec(totals.value as string), dec(total)), type: "percent", hint: "Of all sellable stock" },
    );
  }
  return {
    stats,
    chart: null,
    table: { columns, rows: tableRows, totals, detailLabel: "SKU", defaultSort: { key: scope.showCost ? "value" : "idleDays", dir: "desc" }, emptyMessage: `Every product in stock has sold in the last ${days} days.` },
    notes: [
      `Products with sellable stock and no sale in the last ${days} days (since ${formatDateOnly(windowStart)}). Stock that arrived within that time isn't listed yet.`,
      "Consider a discount, a bundle or a return to the supplier for these, and lower their reorder levels.",
      ...truncatedNote(rows.length),
    ],
    periodLabel: `As of ${formatDateOnly(scope.today)}`,
    filters: [`Not sold for ${days} days`, ...(scope.query.q ? [`Search: ${scope.query.q}`] : [])],
  };
}
