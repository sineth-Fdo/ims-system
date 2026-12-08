import "server-only";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { dec, type Decimal } from "@/lib/money";
import { formatDateOnly } from "@/lib/dates";
import { AGEING_LABELS } from "@/lib/sales/credit";
import { AGEING_BUCKETS } from "@/lib/validations/credit";
import { bucketLabel, bucketShortLabel, periodBounds, periodBuckets, periodDays, previousPeriod, type Grouping } from "@/lib/reports/period";
import { changePercent, percentOf, totalsOf, type ReportCell, type ReportColumn, type ReportRow } from "@/lib/reports/table";
import { openItemsSql } from "@/services/customer-account.service";
import { paymentTakings, salesBuckets, salesFigures, salesTotals } from "@/services/sales-report.service";
import { localBucketSql, money, type ReportBody, type ReportScope } from "./report-support";

/**
 * Financial reports (reports.financial, RPT-07).
 *
 *   Revenue        = net sales without tax (RPT-02)
 *   COGS           = cost of the lines sold − cost of the lines returned (RPT-03)
 *   Gross profit   = revenue − COGS (RPT-04)
 *   Stock losses   = missing stock, count shortfalls and write-offs at average cost; found stock and
 *                    count surpluses are gains. Reported separately from gross profit (RPT-04).
 *
 * Expenses (rent, wages, utilities) are not recorded in this system, so there is no net profit.
 */

// ── Profit ──────────────────────────────────────────────────────────────────

type AdjustmentBucket = { bucket: string; losses: string; gains: string };

/** Stock adjustment value per bucket: losses (negative) and gains (positive). Damage moves and opening stock are not profit or loss. */
async function adjustmentBuckets(start: Date, end: Date, grouping: Grouping | null, timeZone: string): Promise<AdjustmentBucket[]> {
  const bucket = grouping ? localBucketSql(Prisma.sql`created_at`, grouping, timeZone) : Prisma.sql`'all'::text`;
  return prisma.$queryRaw<AdjustmentBucket[]>`
    SELECT ${bucket} AS bucket,
           coalesce(sum(total_cost) FILTER (WHERE total_cost < 0), 0)::text AS losses,
           coalesce(sum(total_cost) FILTER (WHERE total_cost > 0), 0)::text AS gains
      FROM stock_transaction
     WHERE type IN ('ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'WRITE_OFF') AND created_at >= ${start} AND created_at < ${end}
     GROUP BY 1`;
}

/** Revenue, cost and profit for a whole period (dashboard, comparisons). */
export async function profitTotals(start: Date, end: Date, timeZone: string) {
  const [sales, [adj]] = await Promise.all([salesTotals(start, end, timeZone), adjustmentBuckets(start, end, null, timeZone)]);
  const adjustments = dec(adj?.losses ?? 0).plus(dec(adj?.gains ?? 0));
  return { ...sales, losses: dec(adj?.losses ?? 0), gains: dec(adj?.gains ?? 0), adjustments, afterStock: sales.profit.plus(adjustments) };
}

export async function profitReport(scope: ReportScope): Promise<ReportBody> {
  const prev = previousPeriod(scope.period);
  const prevBounds = periodBounds(prev, scope.timeZone);
  const [sales, adjustments, total, before] = await Promise.all([
    salesBuckets(scope.start, scope.end, scope.grouping, scope.timeZone),
    adjustmentBuckets(scope.start, scope.end, scope.grouping, scope.timeZone),
    profitTotals(scope.start, scope.end, scope.timeZone),
    profitTotals(prevBounds.start, prevBounds.end, scope.timeZone),
  ]);
  const salesByKey = new Map(sales.map((r) => [r.bucket, r]));
  const adjByKey = new Map(adjustments.map((r) => [r.bucket, r]));
  const keys = periodBuckets(scope.period, scope.grouping);

  const columns: ReportColumn[] = [
    { key: "period", label: scope.grouping === "day" ? "Day" : scope.grouping === "week" ? "Week" : "Month", type: "text" },
    { key: "netSales", label: "Net sales", type: "money", total: true, secondary: true, hint: "Sales − returns, tax included" },
    { key: "tax", label: "Tax", type: "money", total: true, secondary: true },
    { key: "revenue", label: "Revenue", type: "money", total: true, hint: "Net sales without tax" },
    { key: "cogs", label: "Cost of goods sold", type: "money", total: true },
    { key: "profit", label: "Gross profit", type: "money", total: true },
    { key: "margin", label: "Margin", type: "percent", hint: "Gross profit ÷ revenue" },
    { key: "losses", label: "Stock losses", type: "money", total: true, hint: "Missing, count shortfalls, write-offs" },
    { key: "gains", label: "Stock gains", type: "money", total: true, secondary: true, hint: "Found stock, count surpluses" },
    { key: "afterStock", label: "Profit after stock adjustments", type: "money", total: true },
  ];
  const tableRows: ReportRow[] = keys.map((key) => {
    const f = salesFigures(salesByKey.get(key));
    const a = adjByKey.get(key);
    const losses = dec(a?.losses ?? 0);
    const gains = dec(a?.gains ?? 0);
    return {
      id: key,
      cells: {
        period: key,
        netSales: f.netSales.toFixed(2),
        tax: f.tax.toFixed(2),
        revenue: f.revenue.toFixed(2),
        cogs: f.cogs.toFixed(2),
        profit: f.profit.toFixed(2),
        margin: percentOf(f.profit, f.revenue),
        losses: losses.toFixed(2),
        gains: gains.toFixed(2),
        afterStock: f.profit.plus(losses).plus(gains).toFixed(2),
      },
      display: { period: bucketLabel(key, scope.grouping) },
    };
  });
  const days = periodDays(scope.period);
  const compared = days === 1 ? "Compared with the day before" : `Compared with the ${days} days before`;
  return {
    stats: [
      { label: "Revenue", value: total.revenue.toFixed(2), type: "money", change: changePercent(total.revenue, before.revenue), upIsGood: true, hint: compared },
      { label: "Cost of goods sold", value: total.cogs.toFixed(2), type: "money" },
      { label: "Gross profit", value: total.profit.toFixed(2), type: "money", change: changePercent(total.profit, before.profit), upIsGood: true, alert: total.profit.isNegative(), hint: compared },
      { label: "Gross margin", value: percentOf(total.profit, total.revenue), type: "percent", hint: before.revenue.isZero() ? undefined : `${percentOf(before.profit, before.revenue) ?? "0.0"}% before` },
      { label: "Stock adjustments", value: total.adjustments.toFixed(2), type: "money", alert: total.adjustments.isNegative(), hint: "Losses and gains at average cost" },
      { label: "Profit after stock adjustments", value: total.afterStock.toFixed(2), type: "money", alert: total.afterStock.isNegative() },
    ],
    chart: {
      title: `Gross profit ${scope.grouping === "day" ? "per day" : scope.grouping === "week" ? "per week" : "per month"}`,
      measure: `Gross profit (${scope.currency})`,
      type: "money",
      points: keys.map((key) => ({ key, label: bucketLabel(key, scope.grouping), shortLabel: bucketShortLabel(key, scope.grouping), value: salesFigures(salesByKey.get(key)).profit.toFixed(2) })),
    },
    table: {
      columns,
      rows: tableRows,
      totals: { ...totalsOf(columns, tableRows, { key: "period", text: "Total" }), margin: percentOf(total.profit, total.revenue) },
      defaultSort: { key: "period", dir: "asc" },
      emptyMessage: "No sales in this period.",
    },
    notes: [
      "Revenue = sales less returns, without tax. Sales count on the day they were made, returns on the day they were taken; voided sales are left out.",
      "Cost of goods sold uses each product's weighted average cost at the moment it was sold; a return puts back exactly that cost.",
      "Stock losses and gains are stock adjustments at average cost. Moving stock to damaged is not a loss until it is written off.",
      "Expenses such as rent, wages and utilities are not recorded in this system, so this is gross profit, not net profit.",
    ],
  };
}

// ── Money in and out ────────────────────────────────────────────────────────

export async function cashReport(scope: ReportScope): Promise<ReportBody> {
  const [customerSide, supplierSide] = await Promise.all([
    paymentTakings(scope.start, scope.end, scope.period.from, scope.period.to),
    prisma.$queryRaw<{ methodId: string; name: string; kind: string; sortOrder: number; paid: string; refunded: string }[]>`
      WITH paid AS (
        SELECT payment_method_id AS id, sum(amount) AS amount FROM supplier_payment
         WHERE status = 'POSTED' AND paid_on BETWEEN ${scope.period.from}::date AND ${scope.period.to}::date GROUP BY 1
      ), refunded AS (
        SELECT refund_method_id AS id, sum(refund_amount) AS amount FROM purchase_return
         WHERE refund_amount > 0 AND created_at >= ${scope.start} AND created_at < ${scope.end} GROUP BY 1
      )
      SELECT m.id::text AS "methodId", m.name, m.kind::text AS kind, m.sort_order AS "sortOrder",
             coalesce(paid.amount, 0)::text AS paid, coalesce(refunded.amount, 0)::text AS refunded
        FROM payment_method m LEFT JOIN paid ON paid.id = m.id LEFT JOIN refunded ON refunded.id = m.id
       WHERE paid.id IS NOT NULL OR refunded.id IS NOT NULL`,
  ]);
  type Line = { name: string; kind: string; sales: Decimal; account: Decimal; supplierRefunds: Decimal; customerRefunds: Decimal; supplierPayments: Decimal };
  const methods = new Map<string, Line>();
  const line = (id: string, name: string, kind: string) => {
    const existing = methods.get(id);
    if (existing) return existing;
    const created: Line = { name, kind, sales: dec(0), account: dec(0), supplierRefunds: dec(0), customerRefunds: dec(0), supplierPayments: dec(0) };
    methods.set(id, created);
    return created;
  };
  for (const r of customerSide) {
    const l = line(r.methodId, r.name, r.kind);
    l.sales = dec(r.till);
    l.account = dec(r.account);
    l.customerRefunds = dec(r.refunds);
  }
  for (const r of supplierSide) {
    const l = line(r.methodId, r.name, r.kind);
    l.supplierPayments = dec(r.paid);
    l.supplierRefunds = dec(r.refunded);
  }
  const columns: ReportColumn[] = [
    { key: "method", label: "Payment method", type: "text" },
    { key: "sales", label: "Sales at the till", type: "money", total: true },
    { key: "account", label: "Customer payments", type: "money", total: true },
    { key: "supplierRefunds", label: "Refunds from suppliers", type: "money", total: true, secondary: true },
    { key: "moneyIn", label: "Money in", type: "money", total: true },
    { key: "customerRefunds", label: "Refunds to customers", type: "money", total: true, secondary: true },
    { key: "supplierPayments", label: "Paid to suppliers", type: "money", total: true, secondary: true },
    { key: "moneyOut", label: "Money out", type: "money", total: true },
    { key: "net", label: "Net", type: "money", total: true },
  ];
  const tableRows: ReportRow[] = [...methods.entries()].map(([id, l]) => {
    const moneyIn = l.sales.plus(l.account).plus(l.supplierRefunds);
    const moneyOut = l.customerRefunds.plus(l.supplierPayments);
    return {
      id,
      cells: {
        method: l.name,
        sales: l.sales.toFixed(2),
        account: l.account.toFixed(2),
        supplierRefunds: l.supplierRefunds.toFixed(2),
        moneyIn: moneyIn.toFixed(2),
        customerRefunds: l.customerRefunds.toFixed(2),
        supplierPayments: l.supplierPayments.toFixed(2),
        moneyOut: moneyOut.toFixed(2),
        net: moneyIn.minus(moneyOut).toFixed(2),
      },
    };
  });
  const totals = totalsOf(columns, tableRows, { key: "method", text: "Total" });
  const cashNet = [...methods.values()]
    .filter((l) => l.kind === "CASH")
    .reduce((s, l) => s.plus(l.sales).plus(l.account).plus(l.supplierRefunds).minus(l.customerRefunds).minus(l.supplierPayments), dec(0));
  return {
    stats: [
      { label: "Money in", value: totals.moneyIn, type: "money", hint: "Sales, customer payments and supplier refunds" },
      { label: "Money out", value: totals.moneyOut, type: "money", hint: "Customer refunds and supplier payments" },
      { label: "Net", value: totals.net, type: "money", alert: dec(totals.net as string).isNegative() },
      { label: "Cash, net", value: cashNet.toFixed(2), type: "money", hint: "Change in cash on hand (the till float is not included)" },
    ],
    chart: null,
    table: { columns, rows: tableRows, totals, defaultSort: { key: "moneyIn", dir: "desc" }, emptyMessage: "No money came in or went out in this period." },
    notes: [
      "Till payments count on the day they were taken, customer and supplier payments on their payment date, refunds on the day of the return.",
      "Voided sales and voided (bounced) payments are not included. Payments made outside the system (rent, wages) are not recorded here.",
    ],
  };
}

// ── Balances ────────────────────────────────────────────────────────────────

type Ageing = { owed: string; current: string; d1_30: string; d31_60: string; d61_90: string; d90_plus: string };

const AGEING_COLUMNS = Prisma.sql`
  coalesce(sum(due), 0)::text AS owed,
  coalesce(sum(due) FILTER (WHERE bucket = 'current'), 0)::text AS current,
  coalesce(sum(due) FILTER (WHERE bucket = 'd1_30'), 0)::text AS d1_30,
  coalesce(sum(due) FILTER (WHERE bucket = 'd31_60'), 0)::text AS d31_60,
  coalesce(sum(due) FILTER (WHERE bucket = 'd61_90'), 0)::text AS d61_90,
  coalesce(sum(due) FILTER (WHERE bucket = 'd90_plus'), 0)::text AS d90_plus`;

/** What the shop owes suppliers, aged by days past the bill's due date (no due date = current). */
function payableItemsSql(today: string) {
  return Prisma.sql`
    SELECT due, CASE
             WHEN due_date IS NULL OR due_date >= ${today}::date THEN 'current'
             WHEN ${today}::date - due_date <= 30 THEN 'd1_30'
             WHEN ${today}::date - due_date <= 60 THEN 'd31_60'
             WHEN ${today}::date - due_date <= 90 THEN 'd61_90'
             ELSE 'd90_plus'
           END AS bucket
      FROM (
        SELECT grand_total - returned_amount - paid_amount + refunded_amount AS due, due_date
          FROM purchase WHERE status = 'RECEIVED' AND payment_status <> 'PAID'
        UNION ALL
        SELECT amount - paid_amount, NULL::date FROM supplier_opening_balance WHERE voided_at IS NULL AND paid_amount < amount
      ) open_bills
     WHERE due > 0`;
}

export async function balancesReport(scope: ReportScope): Promise<ReportBody> {
  const [[receivable], [payable], [ledgers], [stock]] = await Promise.all([
    prisma.$queryRaw<Ageing[]>`SELECT ${AGEING_COLUMNS} FROM (${openItemsSql(scope.today, scope.timeZone)}) d`,
    prisma.$queryRaw<Ageing[]>`SELECT ${AGEING_COLUMNS} FROM (${payableItemsSql(scope.today)}) d`,
    prisma.$queryRaw<{ customers: string; suppliers: string }[]>`
      SELECT (SELECT coalesce(sum(amount), 0) FROM customer_ledger_entry)::text AS customers,
             (SELECT coalesce(sum(amount), 0) FROM supplier_ledger_entry)::text AS suppliers`,
    prisma.$queryRaw<{ sellable: string; damaged: string }[]>`
      SELECT coalesce(sum(round(il.quantity * il.average_cost, 2)) FILTER (WHERE l.type <> 'DAMAGED'), 0)::text AS sellable,
             coalesce(sum(round(il.quantity * il.average_cost, 2)) FILTER (WHERE l.type = 'DAMAGED'), 0)::text AS damaged
        FROM inventory_level il JOIN inventory_location l ON l.id = il.location_id WHERE il.quantity > 0`,
  ]);
  const columns: ReportColumn[] = [
    { key: "item", label: "Balance", type: "text" },
    { key: "amount", label: "Amount", type: "money" },
    ...AGEING_BUCKETS.map((b): ReportColumn => ({ key: b, label: AGEING_LABELS[b], type: "money", secondary: b !== "current", hint: b === "current" ? "Not yet due" : "Days past the due date" })),
    { key: "ledger", label: "Ledger balance", type: "money", secondary: true, hint: "Sum of the account ledger" },
    { key: "difference", label: "Difference", type: "money", hint: "Open invoices − ledger: always 0 when the books agree" },
  ];
  const aged = (a: Ageing) => Object.fromEntries(AGEING_BUCKETS.map((b) => [b, money(a[b])])) as Record<string, ReportCell>;
  const notAged = Object.fromEntries(AGEING_BUCKETS.map((b) => [b, null])) as Record<string, ReportCell>;
  const receivableDiff = dec(receivable.owed).minus(dec(ledgers.customers));
  const payableDiff = dec(payable.owed).minus(dec(ledgers.suppliers));
  const tableRows: ReportRow[] = [
    { id: "stock", cells: { item: "Stock on the shop floor, at cost", amount: money(stock.sellable), ...notAged, ledger: null, difference: null }, links: { item: "/reports/stock?view=valuation" } },
    { id: "damaged", cells: { item: "Damaged stock, at cost", amount: money(stock.damaged), ...notAged, ledger: null, difference: null }, links: { item: "/reports/stock?view=damaged" } },
    {
      id: "receivables",
      cells: { item: "Owed by customers", amount: money(receivable.owed), ...aged(receivable), ledger: money(ledgers.customers), difference: receivableDiff.toFixed(2) },
      links: { item: "/sales/receivables" },
    },
    {
      id: "payables",
      cells: { item: "Owed to suppliers", amount: money(payable.owed), ...aged(payable), ledger: money(ledgers.suppliers), difference: payableDiff.toFixed(2) },
      links: { item: "/purchases/payables" },
    },
  ];
  const overdue = (a: Ageing) => dec(a.owed).minus(dec(a.current));
  const agree = receivableDiff.isZero() && payableDiff.isZero();
  return {
    stats: [
      { label: "Stock at cost", value: dec(stock.sellable).plus(dec(stock.damaged)).toFixed(2), type: "money", hint: `${money(stock.damaged)} of it damaged` },
      { label: "Owed by customers", value: money(receivable.owed), type: "money", hint: `${overdue(receivable).toFixed(2)} overdue`, alert: overdue(receivable).gt(0) },
      { label: "Owed to suppliers", value: money(payable.owed), type: "money", hint: `${overdue(payable).toFixed(2)} overdue`, alert: overdue(payable).gt(0) },
      { label: "Accounts agree with the ledgers", value: agree ? "Yes" : "No: see the difference column", type: "text", alert: !agree },
    ],
    chart: null,
    table: { columns, rows: tableRows, totals: null, defaultSort: { key: "_built", dir: "asc" }, emptyMessage: "Nothing to show." },
    notes: [
      "A snapshot of today. Ageing is by days past each invoice's or bill's due date; supplier opening balances and bills without a due date count as not yet due.",
      "The difference column checks the open invoices against the account ledgers (every sale, payment and return is posted to both). Anything other than 0 means the books disagree: report it.",
    ],
    periodLabel: `As of ${formatDateOnly(scope.today)}`,
  };
}
