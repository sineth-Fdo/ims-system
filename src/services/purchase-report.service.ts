import "server-only";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { dec } from "@/lib/money";
import { searchTokens } from "@/lib/catalog/normalize";
import { bucketLabel, bucketShortLabel, periodBounds, periodBuckets, periodDays, previousPeriod, type Grouping } from "@/lib/reports/period";
import { changePercent, percentOf, totalsOf, type ReportCell, type ReportColumn, type ReportRow } from "@/lib/reports/table";
import { productSearchSql } from "@/services/inventory.service";
import { getPayablesSummary } from "@/services/supplier-account.service";
import { dateBucketSql, likeAny, localBucketSql, money, qty, REPORT_ROW_LIMIT, type ReportBody, type ReportScope } from "./report-support";

/**
 * Purchase reports. A purchase counts when its goods were received (drafts and cancelled purchases
 * never do); a return to a supplier on the day it was made; a supplier payment on its paid-on date
 * (voided payments excluded). Amounts are the supplier's bill: tax and charges included.
 */

type PurchaseBucket = { bucket: string; purchases: number; discounts: string; charges: string; tax: string; total: string; returns: number; returned: string; paid: string };

async function purchaseBuckets(start: Date, end: Date, from: string, to: string, grouping: Grouping | null, timeZone: string): Promise<PurchaseBucket[]> {
  const local = (column: Prisma.Sql) => (grouping ? localBucketSql(column, grouping, timeZone) : Prisma.sql`'all'::text`);
  const day = (column: Prisma.Sql) => (grouping ? dateBucketSql(column, grouping) : Prisma.sql`'all'::text`);
  return prisma.$queryRaw<PurchaseBucket[]>`
    WITH p AS (
      SELECT ${local(Prisma.sql`received_at`)} AS bucket, count(*)::int AS purchases, sum(discount_amount) AS discounts,
             sum(charges_total) AS charges, sum(tax_amount) AS tax, sum(grand_total) AS total
        FROM purchase WHERE status = 'RECEIVED' AND received_at >= ${start} AND received_at < ${end}
       GROUP BY 1
    ), r AS (
      SELECT ${local(Prisma.sql`created_at`)} AS bucket, count(*)::int AS returns, sum(total_amount) AS returned
        FROM purchase_return WHERE created_at >= ${start} AND created_at < ${end}
       GROUP BY 1
    ), pay AS (
      SELECT ${day(Prisma.sql`paid_on`)} AS bucket, sum(amount) AS paid
        FROM supplier_payment WHERE status = 'POSTED' AND paid_on BETWEEN ${from}::date AND ${to}::date
       GROUP BY 1
    ), keys AS (SELECT bucket FROM p UNION SELECT bucket FROM r UNION SELECT bucket FROM pay)
    SELECT k.bucket, coalesce(p.purchases, 0) AS purchases, coalesce(p.discounts, 0)::text AS discounts, coalesce(p.charges, 0)::text AS charges,
           coalesce(p.tax, 0)::text AS tax, coalesce(p.total, 0)::text AS total, coalesce(r.returns, 0) AS returns,
           coalesce(r.returned, 0)::text AS returned, coalesce(pay.paid, 0)::text AS paid
      FROM keys k LEFT JOIN p ON p.bucket = k.bucket LEFT JOIN r ON r.bucket = k.bucket LEFT JOIN pay ON pay.bucket = k.bucket`;
}

const NOTES = [
  "Purchases count on the day the goods were received, at the supplier's bill total (discounts, charges and tax included). Drafts and cancelled purchases are not included.",
  "Net purchases = purchases received − returns to suppliers. Paid = supplier payments by their payment date (voided payments excluded).",
];

export async function purchaseSummaryReport(scope: ReportScope): Promise<ReportBody> {
  const prev = previousPeriod(scope.period);
  const prevBounds = periodBounds(prev, scope.timeZone);
  const [rows, [before], payables] = await Promise.all([
    purchaseBuckets(scope.start, scope.end, scope.period.from, scope.period.to, scope.grouping, scope.timeZone),
    purchaseBuckets(prevBounds.start, prevBounds.end, prev.from, prev.to, null, scope.timeZone),
    getPayablesSummary(scope.user),
  ]);
  const byKey = new Map(rows.map((r) => [r.bucket, r]));
  const keys = periodBuckets(scope.period, scope.grouping);
  const columns: ReportColumn[] = [
    { key: "period", label: scope.grouping === "day" ? "Day" : scope.grouping === "week" ? "Week" : "Month", type: "text" },
    { key: "purchases", label: "Purchases", type: "int", total: true, hint: "Purchases received" },
    { key: "discounts", label: "Discounts", type: "money", total: true, secondary: true },
    { key: "charges", label: "Charges", type: "money", total: true, secondary: true, hint: "Freight and other charges on the bills" },
    { key: "tax", label: "Tax", type: "money", total: true, secondary: true },
    { key: "total", label: "Received", type: "money", total: true, hint: "Bill totals of the purchases received" },
    { key: "returned", label: "Returned", type: "money", total: true },
    { key: "net", label: "Net purchases", type: "money", total: true },
    { key: "paid", label: "Paid to suppliers", type: "money", total: true },
  ];
  const tableRows: ReportRow[] = keys.map((key) => {
    const r = byKey.get(key);
    return {
      id: key,
      cells: {
        period: key,
        purchases: r?.purchases ?? 0,
        discounts: money(r?.discounts),
        charges: money(r?.charges),
        tax: money(r?.tax),
        total: money(r?.total),
        returned: money(r?.returned),
        net: dec(r?.total ?? 0).minus(dec(r?.returned ?? 0)).toFixed(2),
        paid: money(r?.paid),
      },
      display: { period: bucketLabel(key, scope.grouping) },
    };
  });
  const totals = totalsOf(columns, tableRows, { key: "period", text: "Total" });
  const net = dec(totals.net as string);
  const beforeNet = dec(before?.total ?? 0).minus(dec(before?.returned ?? 0));
  const days = periodDays(scope.period);
  return {
    stats: [
      { label: "Net purchases", value: net.toFixed(2), type: "money", change: changePercent(net, beforeNet), hint: days === 1 ? "Compared with the day before" : `Compared with the ${days} days before` },
      { label: "Purchases received", value: totals.purchases, type: "int" },
      { label: "Returned to suppliers", value: totals.returned, type: "money" },
      { label: "Paid to suppliers", value: totals.paid, type: "money" },
      { label: "Owed to suppliers today", value: payables.owed, type: "money", hint: `${payables.overdue} overdue`, alert: dec(payables.overdue).gt(0) },
    ],
    chart: {
      title: `Net purchases ${scope.grouping === "day" ? "per day" : scope.grouping === "week" ? "per week" : "per month"}`,
      measure: `Net purchases (${scope.currency})`,
      type: "money",
      points: keys.map((key) => {
        const r = byKey.get(key);
        return { key, label: bucketLabel(key, scope.grouping), shortLabel: bucketShortLabel(key, scope.grouping), value: dec(r?.total ?? 0).minus(dec(r?.returned ?? 0)).toFixed(2) };
      }),
    },
    table: { columns, rows: tableRows, totals, defaultSort: { key: "period", dir: "asc" }, emptyMessage: "No purchases in this period." },
    notes: NOTES,
  };
}

export async function purchasesBySupplierReport(scope: ReportScope): Promise<ReportBody> {
  const words = searchTokens(scope.query.q);
  const search = words.map((w) => Prisma.sql`(s.name ILIKE ${likeAny(w)} OR s.code ILIKE ${likeAny(w)})`);
  const rows = await prisma.$queryRaw<{ id: string; code: string; name: string; purchases: number; total: string; returned: string; paid: string; owes: string }[]>`
    WITH p AS (
      SELECT supplier_id, count(*)::int AS purchases, sum(grand_total) AS total
        FROM purchase WHERE status = 'RECEIVED' AND received_at >= ${scope.start} AND received_at < ${scope.end}
       GROUP BY 1
    ), r AS (
      SELECT supplier_id, sum(total_amount) AS returned FROM purchase_return WHERE created_at >= ${scope.start} AND created_at < ${scope.end} GROUP BY 1
    ), pay AS (
      SELECT supplier_id, sum(amount) AS paid FROM supplier_payment
       WHERE status = 'POSTED' AND paid_on BETWEEN ${scope.period.from}::date AND ${scope.period.to}::date GROUP BY 1
    )
    SELECT s.id::text, s.code, s.name, coalesce(p.purchases, 0) AS purchases, coalesce(p.total, 0)::text AS total,
           coalesce(r.returned, 0)::text AS returned, coalesce(pay.paid, 0)::text AS paid,
           (SELECT coalesce(sum(e.amount), 0) FROM supplier_ledger_entry e WHERE e.supplier_id = s.id)::text AS owes
      FROM supplier s
      LEFT JOIN p ON p.supplier_id = s.id LEFT JOIN r ON r.supplier_id = s.id LEFT JOIN pay ON pay.supplier_id = s.id
     WHERE (p.supplier_id IS NOT NULL OR r.supplier_id IS NOT NULL OR pay.supplier_id IS NOT NULL)
       ${search.length ? Prisma.sql`AND ${Prisma.join(search, " AND ")}` : Prisma.empty}
     LIMIT ${REPORT_ROW_LIMIT}`;
  const totalNet = rows.reduce((s, r) => s.plus(dec(r.total)).minus(dec(r.returned)), dec(0));
  const columns: ReportColumn[] = [
    { key: "supplier", label: "Supplier", type: "text" },
    { key: "purchases", label: "Purchases", type: "int", total: true },
    { key: "total", label: "Received", type: "money", total: true },
    { key: "returned", label: "Returned", type: "money", total: true },
    { key: "net", label: "Net purchases", type: "money", total: true },
    { key: "share", label: "Share", type: "percent", hint: "Of net purchases" },
    { key: "paid", label: "Paid", type: "money", total: true },
    { key: "owes", label: "Owed today", type: "money", total: true, hint: "What the shop owes this supplier now, from any period" },
  ];
  const tableRows: ReportRow[] = rows.map((r) => {
    const net = dec(r.total).minus(dec(r.returned));
    return {
      id: r.id,
      detail: r.code,
      cells: { supplier: r.name, purchases: r.purchases, total: money(r.total), returned: money(r.returned), net: net.toFixed(2), share: percentOf(net, totalNet), paid: money(r.paid), owes: money(r.owes) },
      links: { supplier: `/suppliers/${r.id}` },
    };
  });
  const top = [...tableRows].sort((a, b) => dec(b.cells.net as string).comparedTo(dec(a.cells.net as string)))[0];
  const totals: Record<string, ReportCell> = { ...totalsOf(columns, tableRows, { key: "supplier", text: "Total" }), share: totalNet.isZero() ? null : "100.0" };
  return {
    stats: [
      { label: "Net purchases", value: totalNet.toFixed(2), type: "money" },
      { label: "Suppliers", value: rows.length, type: "int" },
      { label: "Largest supplier", value: top ? (top.cells.supplier as string) : null, type: "text", hint: top ? `${top.cells.share ?? "0.0"}% of net purchases` : undefined },
      { label: "Paid in the period", value: totals.paid, type: "money" },
    ],
    chart: null,
    table: { columns, rows: tableRows, totals, detailLabel: "Code", defaultSort: { key: "net", dir: "desc" }, emptyMessage: scope.query.q ? "No suppliers match the search." : "No purchases, returns or payments in this period." },
    notes: NOTES,
    filters: scope.query.q ? [`Search: ${scope.query.q}`] : [],
  };
}

export async function purchasesByProductReport(scope: ReportScope): Promise<ReportBody> {
  const search = productSearchSql(scope.query.q);
  const rows = await prisma.$queryRaw<
    { id: string; sku: string; name: string; brand: string | null; receivedQty: string; landed: string; purchases: number; lastReceived: string | null; returnedQty: string; returned: string }[]
  >`
    WITH rec AS (
      SELECT pi.product_id, sum(pi.quantity) AS qty, sum(pi.landed_total) AS landed, count(DISTINCT pi.purchase_id)::int AS purchases,
             max(p.received_at) AS last_received
        FROM purchase_item pi JOIN purchase p ON p.id = pi.purchase_id
       WHERE p.status = 'RECEIVED' AND p.received_at >= ${scope.start} AND p.received_at < ${scope.end}
       GROUP BY 1
    ), ret AS (
      SELECT ri.product_id, sum(ri.quantity) AS qty, sum(ri.line_total) AS total
        FROM purchase_return_item ri JOIN purchase_return r ON r.id = ri.return_id
       WHERE r.created_at >= ${scope.start} AND r.created_at < ${scope.end}
       GROUP BY 1
    )
    SELECT p.id::text, p.sku, p.name, b.name AS brand,
           coalesce(rec.qty, 0)::text AS "receivedQty", coalesce(rec.landed, 0)::text AS landed, coalesce(rec.purchases, 0) AS purchases,
           to_char(rec.last_received AT TIME ZONE ${scope.timeZone}, 'YYYY-MM-DD') AS "lastReceived",
           coalesce(ret.qty, 0)::text AS "returnedQty", coalesce(ret.total, 0)::text AS returned
      FROM product p
      LEFT JOIN rec ON rec.product_id = p.id
      LEFT JOIN ret ON ret.product_id = p.id
      LEFT JOIN brand b ON b.id = p.brand_id
     WHERE (rec.product_id IS NOT NULL OR ret.product_id IS NOT NULL)
       ${search.length ? Prisma.sql`AND ${Prisma.join(search, " AND ")}` : Prisma.empty}
     ORDER BY coalesce(rec.landed, 0) DESC, p.name
     LIMIT ${REPORT_ROW_LIMIT + 1}`;
  const truncated = rows.length > REPORT_ROW_LIMIT;
  const list = rows.slice(0, REPORT_ROW_LIMIT);
  const columns: ReportColumn[] = [
    { key: "product", label: "Product", type: "text" },
    { key: "brand", label: "Brand", type: "text", secondary: true },
    { key: "receivedQty", label: "Received", type: "qty" },
    { key: "landed", label: "Landed cost", type: "money", total: true, hint: "Each line's share of the bill, with discounts, charges and tax shared out" },
    { key: "unitCost", label: "Average unit cost", type: "money", secondary: true, hint: "Landed cost ÷ quantity received" },
    { key: "returnedQty", label: "Returned", type: "qty", secondary: true },
    { key: "returned", label: "Returned value", type: "money", total: true, secondary: true },
    { key: "netCost", label: "Net cost", type: "money", total: true, hint: "Landed cost − returned value" },
    { key: "lastReceived", label: "Last received", type: "date", secondary: true },
  ];
  const tableRows: ReportRow[] = list.map((r) => ({
    id: r.id,
    detail: r.sku,
    cells: {
      product: r.name,
      brand: r.brand,
      receivedQty: qty(r.receivedQty),
      landed: money(r.landed),
      unitCost: dec(r.receivedQty).gt(0) ? dec(r.landed).div(dec(r.receivedQty)).toFixed(2) : null,
      returnedQty: qty(r.returnedQty),
      returned: money(r.returned),
      netCost: dec(r.landed).minus(dec(r.returned)).toFixed(2),
      lastReceived: r.lastReceived,
    },
    links: { product: `/products/${r.id}` },
  }));
  const totals = totalsOf(columns, tableRows, { key: "product", text: "Total" });
  return {
    stats: [
      { label: "Landed cost received", value: totals.landed, type: "money" },
      { label: "Products received", value: list.filter((r) => dec(r.receivedQty).gt(0)).length, type: "int" },
      { label: "Returned value", value: totals.returned, type: "money" },
    ],
    chart: null,
    table: { columns, rows: tableRows, totals, detailLabel: "SKU", defaultSort: { key: "landed", dir: "desc" }, emptyMessage: scope.query.q ? "No purchased products match the search." : "No goods were received or returned in this period." },
    notes: [
      "Landed cost is each line's share of the whole bill (after discounts, with its share of charges and tax), the cost that goes into the average cost. Landed costs add up to the bill totals.",
      "Quantities are in each product's own unit, so they are not added up.",
      ...(truncated ? [`Only the first ${REPORT_ROW_LIMIT.toLocaleString("en-US")} products are included.`] : []),
    ],
    filters: scope.query.q ? [`Search: ${scope.query.q}`] : [],
  };
}
