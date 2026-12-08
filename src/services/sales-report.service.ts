import "server-only";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { dec, type Decimal } from "@/lib/money";
import { searchTokens } from "@/lib/catalog/normalize";
import { bucketEnd, bucketLabel, bucketShortLabel, periodBounds, periodBuckets, periodDays, previousPeriod, type Grouping } from "@/lib/reports/period";
import { changePercent, percentOf, totalsOf, type ReportCell, type ReportColumn, type ReportRow, type ReportStat } from "@/lib/reports/table";
import { productSearchSql } from "@/services/inventory.service";
import { likeAny, localBucketSql, money, qty, REPORT_ROW_LIMIT, type ReportBody, type ReportScope } from "./report-support";

/**
 * Sales reports (BUSINESS_RULES RPT-02 … RPT-05).
 *
 * - A sale counts on the shop-local day it was made; a customer return on the day it was taken
 *   (not the day of the original sale), so a closed period never changes after the fact except
 *   by voids, which are only allowed on the day of the sale (SAL-09).
 * - Voided sales are left out everywhere (and counted separately in the summary).
 * - Net sales = sales including tax − returns including tax: what customers actually paid for.
 * - Revenue = net sales without tax (RPT-02). Cost of goods sold = the sale lines' cost snapshot
 *   (average cost when sold) − the cost the returns put back (RPT-03). Gross profit = revenue − COGS.
 */

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

// ── Totals per period bucket ────────────────────────────────────────────────

type SalesBucket = {
  bucket: string;
  sales: number;
  gross: string;
  discounts: string;
  tax: string;
  cost: string;
  voided: number;
  voidedValue: string;
  returns: number;
  returned: string;
  returnTax: string;
  returnCost: string;
};

/** Sales and returns between two instants, per bucket (or as one row when `grouping` is null). */
export async function salesBuckets(start: Date, end: Date, grouping: Grouping | null, timeZone: string): Promise<SalesBucket[]> {
  const bucket = (column: Prisma.Sql) => (grouping ? localBucketSql(column, grouping, timeZone) : Prisma.sql`'all'::text`);
  return prisma.$queryRaw<SalesBucket[]>`
    WITH s AS (
      SELECT ${bucket(Prisma.sql`sold_at`)} AS bucket,
             count(*) FILTER (WHERE status = 'COMPLETED')::int AS sales,
             coalesce(sum(grand_total) FILTER (WHERE status = 'COMPLETED'), 0) AS gross,
             coalesce(sum(discount_total) FILTER (WHERE status = 'COMPLETED'), 0) AS discounts,
             coalesce(sum(tax_total) FILTER (WHERE status = 'COMPLETED'), 0) AS tax,
             coalesce(sum(cost_total) FILTER (WHERE status = 'COMPLETED'), 0) AS cost,
             count(*) FILTER (WHERE status = 'VOIDED')::int AS voided,
             coalesce(sum(grand_total) FILTER (WHERE status = 'VOIDED'), 0) AS voided_value
        FROM sale
       WHERE sold_at >= ${start} AND sold_at < ${end}
       GROUP BY 1
    ), r AS (
      SELECT ${bucket(Prisma.sql`created_at`)} AS bucket, count(*)::int AS returns,
             sum(total_amount) AS returned, sum(tax_amount) AS return_tax, sum(cost_amount) AS return_cost
        FROM sales_return
       WHERE created_at >= ${start} AND created_at < ${end}
       GROUP BY 1
    )
    SELECT coalesce(s.bucket, r.bucket) AS bucket,
           coalesce(s.sales, 0) AS sales, coalesce(s.gross, 0)::text AS gross, coalesce(s.discounts, 0)::text AS discounts,
           coalesce(s.tax, 0)::text AS tax, coalesce(s.cost, 0)::text AS cost,
           coalesce(s.voided, 0) AS voided, coalesce(s.voided_value, 0)::text AS "voidedValue",
           coalesce(r.returns, 0) AS returns, coalesce(r.returned, 0)::text AS returned,
           coalesce(r.return_tax, 0)::text AS "returnTax", coalesce(r.return_cost, 0)::text AS "returnCost"
      FROM s FULL JOIN r ON r.bucket = s.bucket`;
}

export type SalesFigures = {
  sales: number;
  gross: Decimal;
  discounts: Decimal;
  returns: number;
  returned: Decimal;
  netSales: Decimal;
  tax: Decimal;
  revenue: Decimal;
  cogs: Decimal;
  profit: Decimal;
  voided: number;
  voidedValue: Decimal;
};

const ZERO_BUCKET: Omit<SalesBucket, "bucket"> = {
  sales: 0,
  gross: "0",
  discounts: "0",
  tax: "0",
  cost: "0",
  voided: 0,
  voidedValue: "0",
  returns: 0,
  returned: "0",
  returnTax: "0",
  returnCost: "0",
};

/** The derived figures (RPT-02 … RPT-04) from one bucket's raw sums. */
export function salesFigures(b: Omit<SalesBucket, "bucket"> = ZERO_BUCKET): SalesFigures {
  const gross = dec(b.gross);
  const returned = dec(b.returned);
  const netSales = gross.minus(returned);
  const tax = dec(b.tax).minus(dec(b.returnTax));
  const revenue = netSales.minus(tax);
  const cogs = dec(b.cost).minus(dec(b.returnCost));
  return {
    sales: b.sales,
    gross,
    discounts: dec(b.discounts),
    returns: b.returns,
    returned,
    netSales,
    tax,
    revenue,
    cogs,
    profit: revenue.minus(cogs),
    voided: b.voided,
    voidedValue: dec(b.voidedValue),
  };
}

/** Sum of several buckets' raw figures. */
function addBuckets(rows: Omit<SalesBucket, "bucket">[]): Omit<SalesBucket, "bucket"> {
  const sum = (k: keyof Omit<SalesBucket, "bucket" | "sales" | "voided" | "returns">) => rows.reduce((s, r) => s.plus(dec(r[k])), dec(0)).toFixed(2);
  return {
    sales: rows.reduce((s, r) => s + r.sales, 0),
    voided: rows.reduce((s, r) => s + r.voided, 0),
    returns: rows.reduce((s, r) => s + r.returns, 0),
    gross: sum("gross"),
    discounts: sum("discounts"),
    tax: sum("tax"),
    cost: sum("cost"),
    voidedValue: sum("voidedValue"),
    returned: sum("returned"),
    returnTax: sum("returnTax"),
    returnCost: sum("returnCost"),
  };
}

/** Sales figures for a whole period (used for comparisons and the dashboard). */
export async function salesTotals(start: Date, end: Date, timeZone: string): Promise<SalesFigures> {
  const [row] = await salesBuckets(start, end, null, timeZone);
  return salesFigures(row);
}

/** /sales filtered to one bucket of the report (clipped to the report's period). */
function salesListLink(scope: ReportScope, key: string, extra = "") {
  const from = key < scope.period.from ? scope.period.from : key;
  const last = bucketEnd(key, scope.grouping);
  const to = last > scope.period.to ? scope.period.to : last;
  return `/sales?from=${from}&to=${to}${extra}`;
}

const costColumns = (scope: ReportScope): ReportColumn[] =>
  scope.showCost
    ? [
        { key: "revenue", label: "Revenue (excl. tax)", type: "money", total: true, hint: "Net sales without tax", secondary: true },
        { key: "cogs", label: "Cost of goods sold", type: "money", total: true, hint: "Average cost when sold, less the cost returns put back", secondary: true },
        { key: "profit", label: "Gross profit", type: "money", total: true, hint: "Revenue − cost of goods sold" },
        { key: "margin", label: "Margin", type: "percent", hint: "Gross profit ÷ revenue" },
      ]
    : [];

const costCells = (scope: ReportScope, f: { revenue: Decimal; cogs: Decimal; profit: Decimal }): Record<string, ReportCell> =>
  scope.showCost ? { revenue: f.revenue.toFixed(2), cogs: f.cogs.toFixed(2), profit: f.profit.toFixed(2), margin: percentOf(f.profit, f.revenue) } : {};

const SALES_NOTES = [
  "Net sales = sales including tax, less customer returns. A return counts on the day it was taken, not the day of the sale.",
  "Voided sales are not included.",
];
const COST_NOTE =
  "Revenue is net sales without tax. Cost of goods sold uses each product's average cost at the moment it was sold; returns put their cost back. Gross profit = revenue − cost of goods sold (before expenses).";

// ── Summary ─────────────────────────────────────────────────────────────────

export async function salesSummaryReport(scope: ReportScope): Promise<ReportBody> {
  const prev = previousPeriod(scope.period);
  const prevBounds = periodBounds(prev, scope.timeZone);
  const [rows, before] = await Promise.all([
    salesBuckets(scope.start, scope.end, scope.grouping, scope.timeZone),
    salesTotals(prevBounds.start, prevBounds.end, scope.timeZone),
  ]);
  const byKey = new Map(rows.map((r) => [r.bucket, r]));
  const keys = periodBuckets(scope.period, scope.grouping);
  const total = salesFigures(addBuckets(rows));

  const columns: ReportColumn[] = [
    { key: "period", label: scope.grouping === "day" ? "Day" : scope.grouping === "week" ? "Week" : "Month", type: "text" },
    { key: "sales", label: "Sales", type: "int", total: true, hint: "Number of completed sales" },
    { key: "gross", label: "Sales (incl. tax)", type: "money", total: true, secondary: true },
    { key: "discounts", label: "Discounts given", type: "money", total: true, secondary: true },
    { key: "returned", label: "Returns", type: "money", total: true },
    { key: "netSales", label: "Net sales", type: "money", total: true, hint: "Sales − returns, tax included" },
    { key: "tax", label: "Tax", type: "money", total: true, secondary: true, hint: "Tax on sales less tax refunded on returns" },
    ...costColumns(scope),
  ];
  const tableRows: ReportRow[] = keys.map((key) => {
    const f = salesFigures(byKey.get(key));
    return {
      id: key,
      cells: {
        period: key,
        sales: f.sales,
        gross: f.gross.toFixed(2),
        discounts: f.discounts.toFixed(2),
        returned: f.returned.toFixed(2),
        netSales: f.netSales.toFixed(2),
        tax: f.tax.toFixed(2),
        ...costCells(scope, f),
      },
      display: { period: bucketLabel(key, scope.grouping) },
      links: { period: salesListLink(scope, key) },
    };
  });
  const totals = { ...totalsOf(columns, tableRows, { key: "period", text: "Total" }), ...(scope.showCost ? { margin: percentOf(total.profit, total.revenue) } : {}) };
  const days = periodDays(scope.period);
  const comparedTo = days === 1 ? "Compared with the day before" : `Compared with the ${days} days before`;

  const stats: ReportStat[] = [
    { label: "Net sales", value: total.netSales.toFixed(2), type: "money", change: changePercent(total.netSales, before.netSales), upIsGood: true, hint: comparedTo },
    { label: "Sales", value: total.sales, type: "int", change: changePercent(total.sales, before.sales), upIsGood: true, hint: "Completed sales" },
    { label: "Average sale", value: total.sales ? total.gross.div(total.sales).toFixed(2) : null, type: "money", hint: "Sales including tax ÷ number of sales" },
    { label: "Returns", value: total.returned.toFixed(2), type: "money", hint: `${total.returns} ${total.returns === 1 ? "return" : "returns"}` },
    { label: "Discounts given", value: total.discounts.toFixed(2), type: "money", hint: percentOf(total.discounts, total.gross.plus(total.discounts)) ? `${percentOf(total.discounts, total.gross.plus(total.discounts))}% of the price before discounts` : undefined },
    { label: "Tax collected", value: total.tax.toFixed(2), type: "money", hint: "On sales, less tax refunded on returns" },
  ];
  if (scope.showCost) {
    stats.push(
      { label: "Gross profit", value: total.profit.toFixed(2), type: "money", change: changePercent(total.profit, before.profit), upIsGood: true, alert: total.profit.isNegative(), hint: comparedTo },
      { label: "Gross margin", value: percentOf(total.profit, total.revenue), type: "percent", hint: "Gross profit ÷ revenue (excl. tax)" },
    );
  }

  const notes = [...SALES_NOTES, ...(scope.showCost ? [COST_NOTE] : [])];
  if (total.voided) notes.push(`${total.voided} ${total.voided === 1 ? "sale" : "sales"} worth ${total.voidedValue.toFixed(2)} ${scope.currency} were voided in this period.`);

  return {
    stats,
    chart: {
      title: `Net sales ${scope.grouping === "day" ? "per day" : scope.grouping === "week" ? "per week" : "per month"}`,
      measure: `Net sales (${scope.currency})`,
      type: "money",
      points: keys.map((key) => ({ key, label: bucketLabel(key, scope.grouping), shortLabel: bucketShortLabel(key, scope.grouping), value: salesFigures(byKey.get(key)).netSales.toFixed(2) })),
    },
    table: { columns, rows: tableRows, totals, defaultSort: { key: "period", dir: "asc" }, emptyMessage: "No sales in this period." },
    notes,
  };
}

// ── By product, category and brand ──────────────────────────────────────────

type ProductSalesRow = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  brandId: string | null;
  brand: string | null;
  categoryId: string | null;
  category: string | null;
  soldQty: string;
  soldTotal: string;
  soldTax: string;
  soldCost: string;
  returnedQty: string;
  returnedTotal: string;
  returnedTax: string;
  returnedCost: string;
};

/** Every product sold or returned in the period, with its sums. */
async function productSales(scope: ReportScope, q?: string): Promise<{ rows: ProductSalesRow[]; truncated: boolean }> {
  const search = productSearchSql(q);
  const rows = await prisma.$queryRaw<ProductSalesRow[]>`
    WITH sold AS (
      SELECT si.product_id, sum(si.quantity) AS qty, sum(si.line_total) AS total, sum(si.tax_amount) AS tax, sum(si.line_cost) AS cost
        FROM sale_item si JOIN sale s ON s.id = si.sale_id
       WHERE s.status = 'COMPLETED' AND s.sold_at >= ${scope.start} AND s.sold_at < ${scope.end}
       GROUP BY si.product_id
    ), back AS (
      SELECT ri.product_id, sum(ri.quantity) AS qty, sum(ri.line_total) AS total, sum(ri.tax_amount) AS tax, sum(ri.line_cost) AS cost
        FROM sales_return_item ri JOIN sales_return r ON r.id = ri.return_id
       WHERE r.created_at >= ${scope.start} AND r.created_at < ${scope.end}
       GROUP BY ri.product_id
    )
    SELECT p.id::text, p.sku, p.name, p.unit,
           b.id::text AS "brandId", b.name AS brand,
           c.id::text AS "categoryId", CASE WHEN pc.id IS NULL THEN c.name ELSE pc.name || ' › ' || c.name END AS category,
           coalesce(sold.qty, 0)::text AS "soldQty", coalesce(sold.total, 0)::text AS "soldTotal",
           coalesce(sold.tax, 0)::text AS "soldTax", coalesce(sold.cost, 0)::text AS "soldCost",
           coalesce(back.qty, 0)::text AS "returnedQty", coalesce(back.total, 0)::text AS "returnedTotal",
           coalesce(back.tax, 0)::text AS "returnedTax", coalesce(back.cost, 0)::text AS "returnedCost"
      FROM product p
      LEFT JOIN sold ON sold.product_id = p.id
      LEFT JOIN back ON back.product_id = p.id
      LEFT JOIN brand b ON b.id = p.brand_id
      LEFT JOIN category c ON c.id = p.category_id
      LEFT JOIN category pc ON pc.id = c.parent_id
     WHERE (sold.product_id IS NOT NULL OR back.product_id IS NOT NULL)
       ${search.length ? Prisma.sql`AND ${Prisma.join(search, " AND ")}` : Prisma.empty}
     ORDER BY coalesce(sold.total, 0) - coalesce(back.total, 0) DESC, p.name
     LIMIT ${REPORT_ROW_LIMIT + 1}`;
  return { rows: rows.slice(0, REPORT_ROW_LIMIT), truncated: rows.length > REPORT_ROW_LIMIT };
}

function productFigures(r: Pick<ProductSalesRow, "soldTotal" | "soldTax" | "soldCost" | "returnedTotal" | "returnedTax" | "returnedCost">) {
  const netSales = dec(r.soldTotal).minus(dec(r.returnedTotal));
  const revenue = netSales.minus(dec(r.soldTax).minus(dec(r.returnedTax)));
  const cogs = dec(r.soldCost).minus(dec(r.returnedCost));
  return { netSales, revenue, cogs, profit: revenue.minus(cogs) };
}

const truncatedNote = (truncated: boolean) => (truncated ? [`Only the first ${REPORT_ROW_LIMIT.toLocaleString("en-US")} rows are included. Narrow the period or search to see the rest.`] : []);

export async function salesByProductReport(scope: ReportScope): Promise<ReportBody> {
  const { rows, truncated } = await productSales(scope, scope.query.q);
  const figures = rows.map((r) => ({ r, f: productFigures(r) }));
  const totalNet = figures.reduce((s, x) => s.plus(x.f.netSales), dec(0));
  const totalRevenue = figures.reduce((s, x) => s.plus(x.f.revenue), dec(0));
  const totalProfit = figures.reduce((s, x) => s.plus(x.f.profit), dec(0));

  const columns: ReportColumn[] = [
    { key: "product", label: "Product", type: "text" },
    { key: "brand", label: "Brand", type: "text", secondary: true },
    { key: "category", label: "Category", type: "text", secondary: true },
    { key: "soldQty", label: "Sold", type: "qty" },
    { key: "returnedQty", label: "Returned", type: "qty", secondary: true },
    { key: "netQty", label: "Net qty", type: "qty" },
    { key: "netSales", label: "Net sales", type: "money", total: true, hint: "Sold − returned, tax included" },
    { key: "share", label: "Share", type: "percent", hint: "Of all net sales in the list" },
    ...costColumns(scope),
  ];
  const tableRows: ReportRow[] = figures.map(({ r, f }) => ({
    id: r.id,
    detail: r.sku,
    cells: {
      product: r.name,
      brand: r.brand,
      category: r.category,
      soldQty: qty(r.soldQty),
      returnedQty: qty(r.returnedQty),
      netQty: qty(dec(r.soldQty).minus(dec(r.returnedQty))),
      netSales: f.netSales.toFixed(2),
      share: percentOf(f.netSales, totalNet),
      ...costCells(scope, f),
    },
    links: { product: `/products/${r.id}` },
  }));
  const top = figures[0];
  const stats: ReportStat[] = [
    { label: "Net sales", value: totalNet.toFixed(2), type: "money" },
    { label: "Products sold", value: figures.filter((x) => dec(x.r.soldQty).gt(0)).length, type: "int" },
    { label: "Best seller", value: top ? top.r.name : null, type: "text", hint: top ? `${top.f.netSales.toFixed(2)} ${scope.currency} net sales` : undefined },
  ];
  if (scope.showCost) {
    stats.push(
      { label: "Gross profit", value: totalProfit.toFixed(2), type: "money", alert: totalProfit.isNegative() },
      { label: "Gross margin", value: percentOf(totalProfit, totalRevenue), type: "percent" },
    );
  }
  return {
    stats,
    chart: null,
    table: {
      columns,
      rows: tableRows,
      totals: { ...totalsOf(columns, tableRows, { key: "product", text: "Total" }), share: totalNet.isZero() ? null : "100.0", ...(scope.showCost ? { margin: percentOf(totalProfit, totalRevenue) } : {}) },
      detailLabel: "SKU",
      defaultSort: { key: "netSales", dir: "desc" },
      emptyMessage: scope.query.q ? "No sold products match the search." : "No products were sold in this period.",
    },
    notes: [...SALES_NOTES, "Quantities are in each product's own unit, so they are not added up.", ...(scope.showCost ? [COST_NOTE] : []), ...truncatedNote(truncated)],
    filters: scope.query.q ? [`Search: ${scope.query.q}`] : [],
  };
}

/** Category or brand view: the product rows added up per group. */
async function salesByGroupReport(scope: ReportScope, by: "category" | "brand"): Promise<ReportBody> {
  const { rows, truncated } = await productSales(scope);
  const groups = new Map<string, { name: string; products: number; netSales: Decimal; revenue: Decimal; cogs: Decimal; profit: Decimal }>();
  for (const r of rows) {
    const id = (by === "category" ? r.categoryId : r.brandId) ?? "none";
    const name = (by === "category" ? r.category : r.brand) ?? (by === "category" ? "No category" : "No brand");
    const f = productFigures(r);
    const g = groups.get(id) ?? { name, products: 0, netSales: dec(0), revenue: dec(0), cogs: dec(0), profit: dec(0) };
    g.products += 1;
    g.netSales = g.netSales.plus(f.netSales);
    g.revenue = g.revenue.plus(f.revenue);
    g.cogs = g.cogs.plus(f.cogs);
    g.profit = g.profit.plus(f.profit);
    groups.set(id, g);
  }
  const all = [...groups.entries()];
  const totalNet = all.reduce((s, [, g]) => s.plus(g.netSales), dec(0));
  const totalRevenue = all.reduce((s, [, g]) => s.plus(g.revenue), dec(0));
  const totalProfit = all.reduce((s, [, g]) => s.plus(g.profit), dec(0));
  const label = by === "category" ? "Category" : "Brand";
  const columns: ReportColumn[] = [
    { key: "name", label, type: "text" },
    { key: "products", label: "Products sold", type: "int", hint: "Different products sold or returned" },
    { key: "netSales", label: "Net sales", type: "money", total: true },
    { key: "share", label: "Share", type: "percent" },
    ...costColumns(scope),
  ];
  const tableRows: ReportRow[] = all.map(([id, g]) => ({
    id,
    cells: { name: g.name, products: g.products, netSales: g.netSales.toFixed(2), share: percentOf(g.netSales, totalNet), ...costCells(scope, g) },
  }));
  const top = [...all].sort((a, b) => b[1].netSales.comparedTo(a[1].netSales))[0];
  const stats: ReportStat[] = [
    { label: "Net sales", value: totalNet.toFixed(2), type: "money" },
    { label: by === "category" ? "Categories" : "Brands", value: all.length, type: "int" },
    { label: `Top ${label.toLowerCase()}`, value: top ? top[1].name : null, type: "text", hint: top ? `${percentOf(top[1].netSales, totalNet) ?? "0.0"}% of net sales` : undefined },
  ];
  if (scope.showCost) stats.push({ label: "Gross profit", value: totalProfit.toFixed(2), type: "money", alert: totalProfit.isNegative() }, { label: "Gross margin", value: percentOf(totalProfit, totalRevenue), type: "percent" });
  return {
    stats,
    chart: null,
    table: {
      columns,
      rows: tableRows,
      totals: { ...totalsOf(columns, tableRows, { key: "name", text: "Total" }), share: totalNet.isZero() ? null : "100.0", ...(scope.showCost ? { margin: percentOf(totalProfit, totalRevenue) } : {}) },
      defaultSort: { key: "netSales", dir: "desc" },
      emptyMessage: "No sales in this period.",
    },
    notes: [
      ...SALES_NOTES,
      by === "category" ? "Products count under their current category." : "Products count under their current brand.",
      ...(scope.showCost ? [COST_NOTE] : []),
      ...truncatedNote(truncated),
    ],
  };
}

export const salesByCategoryReport = (scope: ReportScope) => salesByGroupReport(scope, "category");
export const salesByBrandReport = (scope: ReportScope) => salesByGroupReport(scope, "brand");

// ── By customer ─────────────────────────────────────────────────────────────

export async function salesByCustomerReport(scope: ReportScope): Promise<ReportBody> {
  const words = searchTokens(scope.query.q);
  const search = words.map((w) => Prisma.sql`(c.name ILIKE ${likeAny(w)} OR c.code ILIKE ${likeAny(w)} OR c.phone ILIKE ${likeAny(w)})`);
  const rows = await prisma.$queryRaw<
    { key: string; customerId: string | null; code: string | null; name: string | null; sales: number; gross: string; tax: string; cost: string; returned: string; returnTax: string; returnCost: string; owes: string | null }[]
  >`
    WITH s AS (
      SELECT coalesce(customer_id, ${NIL_UUID}::uuid) AS key, count(*)::int AS sales, sum(grand_total) AS gross, sum(tax_total) AS tax, sum(cost_total) AS cost
        FROM sale WHERE status = 'COMPLETED' AND sold_at >= ${scope.start} AND sold_at < ${scope.end}
       GROUP BY 1
    ), r AS (
      SELECT coalesce(customer_id, ${NIL_UUID}::uuid) AS key, sum(total_amount) AS returned, sum(tax_amount) AS return_tax, sum(cost_amount) AS return_cost
        FROM sales_return WHERE created_at >= ${scope.start} AND created_at < ${scope.end}
       GROUP BY 1
    )
    SELECT coalesce(s.key, r.key)::text AS key, c.id::text AS "customerId", c.code, c.name,
           coalesce(s.sales, 0) AS sales, coalesce(s.gross, 0)::text AS gross, coalesce(s.tax, 0)::text AS tax, coalesce(s.cost, 0)::text AS cost,
           coalesce(r.returned, 0)::text AS returned, coalesce(r.return_tax, 0)::text AS "returnTax", coalesce(r.return_cost, 0)::text AS "returnCost",
           CASE WHEN c.id IS NULL THEN NULL ELSE (SELECT coalesce(sum(e.amount), 0) FROM customer_ledger_entry e WHERE e.customer_id = c.id)::text END AS owes
      FROM s FULL JOIN r ON r.key = s.key
      LEFT JOIN customer c ON c.id = coalesce(s.key, r.key)
     WHERE ${search.length ? Prisma.sql`c.id IS NOT NULL AND ${Prisma.join(search, " AND ")}` : Prisma.sql`TRUE`}
     LIMIT ${REPORT_ROW_LIMIT + 1}`;
  const truncated = rows.length > REPORT_ROW_LIMIT;
  const list = rows.slice(0, REPORT_ROW_LIMIT).map((r) => {
    const netSales = dec(r.gross).minus(dec(r.returned));
    const revenue = netSales.minus(dec(r.tax).minus(dec(r.returnTax)));
    const cogs = dec(r.cost).minus(dec(r.returnCost));
    return { r, netSales, revenue, cogs, profit: revenue.minus(cogs) };
  });
  const totalNet = list.reduce((s, x) => s.plus(x.netSales), dec(0));
  const totalRevenue = list.reduce((s, x) => s.plus(x.revenue), dec(0));
  const totalProfit = list.reduce((s, x) => s.plus(x.profit), dec(0));
  const walkIn = list.find((x) => !x.r.customerId);
  const registered = list.filter((x) => x.r.customerId);

  const columns: ReportColumn[] = [
    { key: "customer", label: "Customer", type: "text" },
    { key: "sales", label: "Sales", type: "int", total: true },
    { key: "returned", label: "Returns", type: "money", total: true, secondary: true },
    { key: "netSales", label: "Net sales", type: "money", total: true },
    { key: "share", label: "Share", type: "percent" },
    { key: "average", label: "Average sale", type: "money", secondary: true },
    { key: "owes", label: "Owes today", type: "money", total: true, hint: "Everything the customer owes now, from any period" },
    ...(scope.showCost ? costColumns(scope).filter((c) => c.key === "profit" || c.key === "margin") : []),
  ];
  const tableRows: ReportRow[] = list.map(({ r, netSales, revenue, profit }) => ({
    id: r.key,
    detail: r.code,
    cells: {
      customer: r.customerId ? r.name : "Walk-in customers",
      sales: r.sales,
      returned: money(r.returned),
      netSales: netSales.toFixed(2),
      share: percentOf(netSales, totalNet),
      average: r.sales ? dec(r.gross).div(r.sales).toFixed(2) : null,
      owes: r.owes === null ? null : money(r.owes),
      ...((scope.showCost ? { profit: profit.toFixed(2), margin: percentOf(profit, revenue) } : {}) as Record<string, ReportCell>),
    },
    links: r.customerId ? { customer: `/customers/${r.customerId}` } : undefined,
  }));
  const stats: ReportStat[] = [
    { label: "Net sales to registered customers", value: registered.reduce((s, x) => s.plus(x.netSales), dec(0)).toFixed(2), type: "money", hint: `${registered.length} customers` },
    { label: "Walk-in net sales", value: (walkIn?.netSales ?? dec(0)).toFixed(2), type: "money" },
    { label: "Registered share", value: percentOf(registered.reduce((s, x) => s.plus(x.netSales), dec(0)), totalNet), type: "percent", hint: "Of all net sales" },
  ];
  if (scope.showCost) stats.push({ label: "Gross profit", value: totalProfit.toFixed(2), type: "money", alert: totalProfit.isNegative() });
  return {
    stats,
    chart: null,
    table: {
      columns,
      rows: tableRows,
      totals: { ...totalsOf(columns, tableRows, { key: "customer", text: "Total" }), share: totalNet.isZero() ? null : "100.0", ...(scope.showCost ? { margin: percentOf(totalProfit, totalRevenue) } : {}) },
      detailLabel: "Code",
      defaultSort: { key: "netSales", dir: "desc" },
      emptyMessage: scope.query.q ? "No customers with sales match the search." : "No sales in this period.",
    },
    notes: [...SALES_NOTES, "Returns count for the customer of the original sale.", ...(scope.showCost ? [COST_NOTE] : []), ...truncatedNote(truncated)],
    filters: scope.query.q ? [`Search: ${scope.query.q}`] : [],
  };
}

// ── By staff member ─────────────────────────────────────────────────────────

export async function salesByStaffReport(scope: ReportScope): Promise<ReportBody> {
  const rows = await prisma.$queryRaw<
    { userId: string; name: string; sales: number; gross: string; discounts: string; tax: string; cost: string; voided: number; returns: number; returned: string; returnTax: string; returnCost: string }[]
  >`
    WITH s AS (
      SELECT sold_by_id AS user_id,
             count(*) FILTER (WHERE status = 'COMPLETED')::int AS sales,
             coalesce(sum(grand_total) FILTER (WHERE status = 'COMPLETED'), 0) AS gross,
             coalesce(sum(discount_total) FILTER (WHERE status = 'COMPLETED'), 0) AS discounts,
             coalesce(sum(tax_total) FILTER (WHERE status = 'COMPLETED'), 0) AS tax,
             coalesce(sum(cost_total) FILTER (WHERE status = 'COMPLETED'), 0) AS cost,
             count(*) FILTER (WHERE status = 'VOIDED')::int AS voided
        FROM sale WHERE sold_at >= ${scope.start} AND sold_at < ${scope.end}
       GROUP BY 1
    ), r AS (
      SELECT s.sold_by_id AS user_id, count(*)::int AS returns, sum(r.total_amount) AS returned, sum(r.tax_amount) AS return_tax, sum(r.cost_amount) AS return_cost
        FROM sales_return r JOIN sale s ON s.id = r.sale_id
       WHERE r.created_at >= ${scope.start} AND r.created_at < ${scope.end}
       GROUP BY 1
    )
    SELECT u.id::text AS "userId", u.full_name AS name,
           coalesce(s.sales, 0) AS sales, coalesce(s.gross, 0)::text AS gross, coalesce(s.discounts, 0)::text AS discounts,
           coalesce(s.tax, 0)::text AS tax, coalesce(s.cost, 0)::text AS cost, coalesce(s.voided, 0) AS voided,
           coalesce(r.returns, 0) AS returns, coalesce(r.returned, 0)::text AS returned,
           coalesce(r.return_tax, 0)::text AS "returnTax", coalesce(r.return_cost, 0)::text AS "returnCost"
      FROM (SELECT user_id FROM s UNION SELECT user_id FROM r) x
      JOIN user_profile u ON u.id = x.user_id
      LEFT JOIN s ON s.user_id = x.user_id
      LEFT JOIN r ON r.user_id = x.user_id`;
  const list = rows.map((r) => {
    const netSales = dec(r.gross).minus(dec(r.returned));
    const revenue = netSales.minus(dec(r.tax).minus(dec(r.returnTax)));
    return { r, netSales, revenue, profit: revenue.minus(dec(r.cost).minus(dec(r.returnCost))) };
  });
  const totalNet = list.reduce((s, x) => s.plus(x.netSales), dec(0));
  const totalRevenue = list.reduce((s, x) => s.plus(x.revenue), dec(0));
  const totalProfit = list.reduce((s, x) => s.plus(x.profit), dec(0));
  const columns: ReportColumn[] = [
    { key: "staff", label: "Staff member", type: "text" },
    { key: "sales", label: "Sales", type: "int", total: true },
    { key: "gross", label: "Sales (incl. tax)", type: "money", total: true, secondary: true },
    { key: "discounts", label: "Discounts given", type: "money", total: true },
    { key: "returned", label: "Returns", type: "money", total: true, hint: "Returns of this person's sales, taken in the period" },
    { key: "netSales", label: "Net sales", type: "money", total: true },
    { key: "average", label: "Average sale", type: "money", secondary: true },
    { key: "voided", label: "Voided", type: "int", total: true, hint: "Sales this person made that were voided" },
    ...(scope.showCost ? costColumns(scope).filter((c) => c.key === "profit" || c.key === "margin") : []),
  ];
  const tableRows: ReportRow[] = list.map(({ r, netSales, revenue, profit }) => ({
    id: r.userId,
    cells: {
      staff: r.name,
      sales: r.sales,
      gross: money(r.gross),
      discounts: money(r.discounts),
      returned: money(r.returned),
      netSales: netSales.toFixed(2),
      average: r.sales ? dec(r.gross).div(r.sales).toFixed(2) : null,
      voided: r.voided,
      ...((scope.showCost ? { profit: profit.toFixed(2), margin: percentOf(profit, revenue) } : {}) as Record<string, ReportCell>),
    },
    links: { staff: `/sales?soldById=${r.userId}&from=${scope.period.from}&to=${scope.period.to}` },
  }));
  const top = [...list].sort((a, b) => b.netSales.comparedTo(a.netSales))[0];
  const totalDiscounts = list.reduce((s, x) => s.plus(dec(x.r.discounts)), dec(0));
  return {
    stats: [
      { label: "Net sales", value: totalNet.toFixed(2), type: "money" },
      { label: "Staff who sold", value: list.filter((x) => x.r.sales > 0).length, type: "int" },
      { label: "Top seller", value: top ? top.r.name : null, type: "text", hint: top ? `${percentOf(top.netSales, totalNet) ?? "0.0"}% of net sales` : undefined },
      { label: "Discounts given", value: totalDiscounts.toFixed(2), type: "money" },
    ],
    chart: null,
    table: {
      columns,
      rows: tableRows,
      totals: { ...totalsOf(columns, tableRows, { key: "staff", text: "Total" }), ...(scope.showCost ? { margin: percentOf(totalProfit, totalRevenue) } : {}) },
      defaultSort: { key: "netSales", dir: "desc" },
      emptyMessage: "No sales in this period.",
    },
    notes: [...SALES_NOTES, "A return counts against the person who made the original sale.", ...(scope.showCost ? [COST_NOTE] : [])],
  };
}

// ── By payment method ───────────────────────────────────────────────────────

export type PaymentMethodTakings = { methodId: string; name: string; kind: string; till: string; tillCount: number; account: string; accountCount: number; refunds: string; refundCount: number };

/** Money taken per method: at the till (completed sales), on account (posted customer payments), less refunds. */
export async function paymentTakings(start: Date, end: Date, from: string, to: string): Promise<PaymentMethodTakings[]> {
  return prisma.$queryRaw<PaymentMethodTakings[]>`
    WITH till AS (
      SELECT sp.payment_method_id AS id, count(*)::int AS n, sum(sp.amount) AS amount
        FROM sale_payment sp JOIN sale s ON s.id = sp.sale_id
       WHERE s.status = 'COMPLETED' AND sp.received_at >= ${start} AND sp.received_at < ${end}
       GROUP BY 1
    ), account AS (
      SELECT payment_method_id AS id, count(*)::int AS n, sum(amount) AS amount
        FROM customer_payment
       WHERE status = 'POSTED' AND received_on BETWEEN ${from}::date AND ${to}::date
       GROUP BY 1
    ), refund AS (
      SELECT refund_method_id AS id, count(*)::int AS n, sum(refund_amount) AS amount
        FROM sales_return
       WHERE refund_amount > 0 AND created_at >= ${start} AND created_at < ${end}
       GROUP BY 1
    )
    SELECT m.id::text AS "methodId", m.name, m.kind::text AS kind,
           coalesce(till.amount, 0)::text AS till, coalesce(till.n, 0) AS "tillCount",
           coalesce(account.amount, 0)::text AS account, coalesce(account.n, 0) AS "accountCount",
           coalesce(refund.amount, 0)::text AS refunds, coalesce(refund.n, 0) AS "refundCount"
      FROM payment_method m
      LEFT JOIN till ON till.id = m.id
      LEFT JOIN account ON account.id = m.id
      LEFT JOIN refund ON refund.id = m.id
     WHERE till.id IS NOT NULL OR account.id IS NOT NULL OR refund.id IS NOT NULL
     ORDER BY m.sort_order, m.name`;
}

export async function salesByPaymentReport(scope: ReportScope): Promise<ReportBody> {
  const rows = await paymentTakings(scope.start, scope.end, scope.period.from, scope.period.to);
  const list = rows.map((r) => ({ r, received: dec(r.till).plus(dec(r.account)), net: dec(r.till).plus(dec(r.account)).minus(dec(r.refunds)) }));
  const totalNet = list.reduce((s, x) => s.plus(x.net), dec(0));
  const totalReceived = list.reduce((s, x) => s.plus(x.received), dec(0));
  const totalRefunds = list.reduce((s, x) => s.plus(dec(x.r.refunds)), dec(0));
  const cash = list.filter((x) => x.r.kind === "CASH").reduce((s, x) => s.plus(x.net), dec(0));
  const columns: ReportColumn[] = [
    { key: "method", label: "Payment method", type: "text" },
    { key: "till", label: "Taken at the till", type: "money", total: true, hint: "Payments on completed sales (change already given back)" },
    { key: "account", label: "Customer payments", type: "money", total: true, hint: "Payments received against customer accounts" },
    { key: "refunds", label: "Refunds", type: "money", total: true, hint: "Money given back on customer returns" },
    { key: "net", label: "Net received", type: "money", total: true },
    { key: "share", label: "Share", type: "percent", hint: "Of net received" },
    { key: "count", label: "Payments", type: "int", total: true, secondary: true },
  ];
  const tableRows: ReportRow[] = list.map(({ r, net }) => ({
    id: r.methodId,
    cells: { method: r.name, till: money(r.till), account: money(r.account), refunds: money(r.refunds), net: net.toFixed(2), share: percentOf(net, totalNet), count: r.tillCount + r.accountCount },
  }));
  return {
    stats: [
      { label: "Received", value: totalReceived.toFixed(2), type: "money", hint: "At the till and from customers on account" },
      { label: "Refunded", value: totalRefunds.toFixed(2), type: "money" },
      { label: "Net received", value: totalNet.toFixed(2), type: "money" },
      { label: "Cash, net", value: cash.toFixed(2), type: "money", hint: "Cash taken less cash refunded (the till float is not included)" },
    ],
    chart: null,
    table: { columns, rows: tableRows, totals: { ...totalsOf(columns, tableRows, { key: "method", text: "Total" }), share: totalNet.isZero() ? null : "100.0" }, defaultSort: { key: "net", dir: "desc" }, emptyMessage: "No money was taken in this period." },
    notes: [
      "Till payments count on the day they were taken; customer payments on the date received; refunds on the day of the return.",
      "Payments on voided sales and voided (bounced) customer payments are not included.",
    ],
  };
}
