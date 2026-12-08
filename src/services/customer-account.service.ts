import "server-only";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { dec } from "@/lib/money";
import { addDays, localDateString, zonedMidnight } from "@/lib/dates";
import { searchTokens } from "@/lib/catalog/normalize";
import { availableCredit, creditDueDate, creditProblems } from "@/lib/sales/credit";
import type { CustomerStatementQuery, ReceivablesQuery } from "@/lib/validations/credit";
import { customerBalance, customerDue } from "@/repositories/customer-ledger.repository";
import { getAllSettings } from "./settings.service";

/**
 * What customers owe the shop (read side, BUSINESS_RULES CRD-01, CRD-05, CRD-06). Balances come
 * from the customer ledger; per-invoice amounts come from the sales and opening balances, which the
 * reconciliation in customer-ledger.repository.ts keeps equal to it. Visible with customers.view.
 */

function localDayStart(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return zonedMidnight(y, m, d, timeZone);
}

/** Balance, credit and overdue figures for one customer (account tab, till, payment form). */
export async function getCustomerAccount(user: PermissionSubject, customerId: string) {
  requirePermission(user, "customers.view");
  const { localization, sales } = await getAllSettings();
  const today = localDateString(new Date(), localization.timezone);
  const [customer, balance, due, openingBalance, openSales, sold] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, name: true, creditLimit: true, creditDays: true, isActive: true } }),
    customerBalance(prisma, customerId),
    customerDue(prisma, customerId, today),
    prisma.customerOpeningBalance.findFirst({
      where: { customerId, voidedAt: null },
      select: { id: true, amount: true, paidAmount: true, asOfDate: true, dueDate: true, notes: true, createdAt: true, createdBy: { select: { fullName: true } } },
    }),
    prisma.sale.count({ where: { customerId, status: "COMPLETED", paymentStatus: { not: "PAID" } } }),
    prisma.sale.aggregate({ where: { customerId, status: "COMPLETED" }, _sum: { grandTotal: true, returnedAmount: true }, _count: true }),
  ]);
  if (!customer) throw new NotFoundError("Customer");
  const creditLimit = customer.creditLimit === null ? null : customer.creditLimit.toFixed(2);
  const standing = { creditLimit, balance, overdue: due.overdue };
  const available = availableCredit(standing);
  return {
    balance: balance.toFixed(2),
    creditLimit,
    /** null = no credit account. */
    available: available === null ? null : available.toFixed(2),
    /** The customer's own period, or the shop default. */
    creditDays: customer.creditDays ?? sales.defaultCreditDays,
    /** When a credit sale made today would be due. */
    dueDateIfSoldToday: creditDueDate(today, customer.creditDays, sales.defaultCreditDays),
    overdueAmount: due.overdue.toFixed(2),
    overdueInvoices: due.overdueInvoices,
    oldestOverdue: due.oldestOverdue,
    /** Credit hold (CRD-08): new credit needs a manager while invoices are overdue. */
    onHold: creditProblems(standing, "0.01", { blockWhenOverdue: sales.blockCreditWhenOverdue }).some((p) => p.code === "CUSTOMER_OVERDUE"),
    openInvoices: openSales + (openingBalance && dec(openingBalance.paidAmount).lt(dec(openingBalance.amount)) ? 1 : 0),
    salesCount: sold._count,
    soldTotal: dec(sold._sum.grandTotal ?? 0).minus(dec(sold._sum.returnedAmount ?? 0)).toFixed(2),
    openingBalance,
  };
}
export type CustomerAccount = Awaited<ReturnType<typeof getCustomerAccount>>;

type StatementRowRaw = {
  id: bigint;
  type: string;
  amount: string;
  description: string;
  createdAt: Date;
  createdBy: string;
  saleId: string | null;
  invoiceNumber: string | null;
  paymentId: string | null;
  receiptNumber: string | null;
  returnId: string | null;
  returnNumber: string | null;
};

/** Most rows on one statement; a longer period is narrowed (the totals stay right). */
export const STATEMENT_MAX_ROWS = 1000;

/**
 * CRD-06: the customer's account statement for a date range (shop calendar days, inclusive):
 * the balance brought forward from before the range, every entry in it oldest first with the
 * balance after it, and the closing balance. Default range: the last 90 days.
 */
export async function getCustomerStatement(user: PermissionSubject, customerId: string, query: CustomerStatementQuery) {
  requirePermission(user, "customers.view");
  const { localization } = await getAllSettings();
  const tz = localization.timezone;
  const today = localDateString(new Date(), tz);
  let from = query.from ?? addDays(query.to ?? today, -90);
  let to = query.to ?? today;
  if (from > to) [from, to] = [to, from];
  const start = localDayStart(from, tz);
  const end = localDayStart(addDays(to, 1), tz);

  const [customer, opening, rows, totals] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, code: true, name: true, phone: true, address: true } }),
    prisma.$queryRaw<{ balance: string }[]>`
      SELECT coalesce(sum(amount), 0)::text AS balance FROM customer_ledger_entry
       WHERE customer_id = ${customerId}::uuid AND created_at < ${start}`,
    prisma.$queryRaw<StatementRowRaw[]>`
      SELECT e.id, e.type::text AS type, e.amount::text AS amount, e.description, e.created_at AS "createdAt",
             u.full_name AS "createdBy",
             s.id::text AS "saleId", s.invoice_number AS "invoiceNumber",
             cp.id::text AS "paymentId", cp.receipt_number AS "receiptNumber",
             r.id::text AS "returnId", r.return_number AS "returnNumber"
        FROM customer_ledger_entry e
        JOIN user_profile u ON u.id = e.created_by_id
        LEFT JOIN sale s ON s.id = e.sale_id
        LEFT JOIN customer_payment cp ON cp.id = e.customer_payment_id
        LEFT JOIN sales_return r ON r.id = e.sales_return_id
       WHERE e.customer_id = ${customerId}::uuid AND e.created_at >= ${start} AND e.created_at < ${end}
       ORDER BY e.created_at, e.id
       LIMIT ${STATEMENT_MAX_ROWS}`,
    prisma.$queryRaw<{ debits: string; credits: string; count: number }[]>`
      SELECT coalesce(sum(amount) FILTER (WHERE amount > 0), 0)::text AS debits,
             coalesce(-sum(amount) FILTER (WHERE amount < 0), 0)::text AS credits,
             count(*)::int AS count
        FROM customer_ledger_entry
       WHERE customer_id = ${customerId}::uuid AND created_at >= ${start} AND created_at < ${end}`,
  ]);
  if (!customer) throw new NotFoundError("Customer");
  const openingBalance = dec(opening[0]?.balance ?? 0);
  let running = openingBalance;
  const entries = rows.map((r) => {
    running = running.plus(dec(r.amount));
    return { ...r, id: r.id.toString(), amount: dec(r.amount).toFixed(2), balanceAfter: running.toFixed(2) };
  });
  const charged = dec(totals[0]?.debits ?? 0);
  const credited = dec(totals[0]?.credits ?? 0);
  return {
    customer,
    from,
    to,
    openingBalance: openingBalance.toFixed(2),
    /** Σ increases (sales, refunds, voided payments) in the range. */
    charged: charged.toFixed(2),
    /** Σ decreases (payments, returns, voids) in the range. */
    credited: credited.toFixed(2),
    closingBalance: openingBalance.plus(charged).minus(credited).toFixed(2),
    entries,
    /** More entries than shown: narrow the dates. */
    truncated: (totals[0]?.count ?? 0) > entries.length,
  };
}
export type CustomerStatement = Awaited<ReturnType<typeof getCustomerStatement>>;
export type CustomerStatementEntry = CustomerStatement["entries"][number];

// ── Receivables ─────────────────────────────────────────────────────────────

/** Open invoices of every customer, with the ageing bucket of each (days past due on `today`). */
export function openItemsSql(today: string, timeZone: string) {
  return Prisma.sql`
    SELECT customer_id, due, due_date,
           CASE
             WHEN due_date >= ${today}::date THEN 'current'
             WHEN ${today}::date - due_date <= 30 THEN 'd1_30'
             WHEN ${today}::date - due_date <= 60 THEN 'd31_60'
             WHEN ${today}::date - due_date <= 90 THEN 'd61_90'
             ELSE 'd90_plus'
           END AS bucket
      FROM (
        SELECT customer_id, grand_total - returned_amount - paid_amount + refunded_amount AS due,
               coalesce(due_date, (sold_at AT TIME ZONE ${timeZone})::date) AS due_date
          FROM sale WHERE status = 'COMPLETED' AND payment_status <> 'PAID' AND customer_id IS NOT NULL
        UNION ALL
        SELECT customer_id, amount - paid_amount, due_date
          FROM customer_opening_balance WHERE voided_at IS NULL AND paid_amount < amount
      ) open_items
     WHERE due > 0`;
}

const bucketColumns = Prisma.sql`
  coalesce(sum(d.due) FILTER (WHERE d.bucket = 'current'), 0)::text AS "current",
  coalesce(sum(d.due) FILTER (WHERE d.bucket = 'd1_30'), 0)::text AS "d1_30",
  coalesce(sum(d.due) FILTER (WHERE d.bucket = 'd31_60'), 0)::text AS "d31_60",
  coalesce(sum(d.due) FILTER (WHERE d.bucket = 'd61_90'), 0)::text AS "d61_90",
  coalesce(sum(d.due) FILTER (WHERE d.bucket = 'd90_plus'), 0)::text AS "d90_plus"`;

type Buckets = { current: string; d1_30: string; d31_60: string; d61_90: string; d90_plus: string };
const fixBuckets = (b: Buckets): Buckets => ({
  current: dec(b.current).toFixed(2),
  d1_30: dec(b.d1_30).toFixed(2),
  d31_60: dec(b.d31_60).toFixed(2),
  d61_90: dec(b.d61_90).toFixed(2),
  d90_plus: dec(b.d90_plus).toFixed(2),
});

export type ReceivableRow = Buckets & {
  customerId: string;
  code: string;
  name: string;
  phone: string | null;
  creditLimit: string | null;
  amountDue: string;
  overdueAmount: string;
  openInvoices: number;
  oldestDueDate: Date | null;
};

/** Customers who owe money, with an ageing breakdown, most overdue first. */
export async function listReceivables(user: PermissionSubject, query: ReceivablesQuery) {
  requirePermission(user, "customers.view");
  const { localization } = await getAllSettings();
  const today = localDateString(new Date(), localization.timezone);
  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
  for (const token of searchTokens(query.q)) {
    conditions.push(Prisma.sql`(c.name ILIKE ${`%${token}%`} OR c.code ILIKE ${`%${token}%`} OR c.phone ILIKE ${`%${token}%`})`);
  }
  const having = query.overdue ? Prisma.sql`HAVING sum(d.due) FILTER (WHERE d.bucket <> 'current') > 0` : Prisma.empty;
  const base = Prisma.sql`
    FROM (${openItemsSql(today, localization.timezone)}) d
    JOIN customer c ON c.id = d.customer_id
    WHERE ${Prisma.join(conditions, " AND ")}
    GROUP BY c.id, c.code, c.name, c.phone, c.credit_limit
    ${having}`;
  const [rows, countRows] = await Promise.all([
    prisma.$queryRaw<(Buckets & Omit<ReceivableRow, keyof Buckets>)[]>`
      SELECT c.id::text AS "customerId", c.code, c.name, c.phone, c.credit_limit::text AS "creditLimit",
             sum(d.due)::text AS "amountDue",
             coalesce(sum(d.due) FILTER (WHERE d.bucket <> 'current'), 0)::text AS "overdueAmount",
             count(*)::int AS "openInvoices",
             min(d.due_date) AS "oldestDueDate",
             ${bucketColumns}
      ${base}
      ORDER BY coalesce(sum(d.due) FILTER (WHERE d.bucket <> 'current'), 0) DESC, sum(d.due) DESC, c.name, c.id
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
    prisma.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total FROM (SELECT c.id ${base}) x`,
  ]);
  return {
    rows: rows.map((r) => ({
      ...r,
      ...fixBuckets(r),
      creditLimit: r.creditLimit === null ? null : dec(r.creditLimit).toFixed(2),
      amountDue: dec(r.amountDue).toFixed(2),
      overdueAmount: dec(r.overdueAmount).toFixed(2),
    })),
    total: countRows[0]?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Totals for the dashboard and the receivables page header: owed, overdue and the ageing buckets. */
export async function getReceivablesSummary(user: PermissionSubject) {
  requirePermission(user, "customers.view");
  const { localization } = await getAllSettings();
  const today = localDateString(new Date(), localization.timezone);
  const [row] = await prisma.$queryRaw<(Buckets & { owed: string; overdue: string; customers: number; overdueCustomers: number })[]>`
    SELECT coalesce(sum(d.due), 0)::text AS owed,
           coalesce(sum(d.due) FILTER (WHERE d.bucket <> 'current'), 0)::text AS overdue,
           count(DISTINCT d.customer_id)::int AS customers,
           count(DISTINCT d.customer_id) FILTER (WHERE d.bucket <> 'current')::int AS "overdueCustomers",
           ${bucketColumns}
      FROM (${openItemsSql(today, localization.timezone)}) d`;
  return {
    owed: dec(row.owed).toFixed(2),
    overdue: dec(row.overdue).toFixed(2),
    customers: row.customers,
    overdueCustomers: row.overdueCustomers,
    buckets: fixBuckets(row),
  };
}
export type ReceivablesSummary = Awaited<ReturnType<typeof getReceivablesSummary>>;
