import "server-only";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { dec } from "@/lib/money";
import { localDateString } from "@/lib/dates";
import { searchTokens } from "@/lib/catalog/normalize";
import { supplierBalance } from "@/repositories/supplier-ledger.repository";
import { getSetting } from "./settings.service";

/**
 * What the shop owes its suppliers (read side). Balances come from the supplier ledger; the
 * per-bill amounts come from the purchases and opening balances, which the reconciliation in
 * supplier-ledger.repository.ts keeps equal to it. Visible to anyone with purchases.view.
 */

export async function getSupplierAccount(user: PermissionSubject, supplierId: string) {
  requirePermission(user, "purchases.view");
  const localization = await getSetting("localization");
  const today = localDateString(new Date(), localization.timezone); // YYYY-MM-DD, compared as a SQL date
  const [supplier, balance, openingBalance, open, overdue, received] = await Promise.all([
    prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true } }),
    supplierBalance(prisma, supplierId),
    prisma.supplierOpeningBalance.findFirst({
      where: { supplierId, voidedAt: null },
      select: { id: true, amount: true, paidAmount: true, asOfDate: true, notes: true, createdAt: true, createdBy: { select: { fullName: true } } },
    }),
    prisma.purchase.count({ where: { supplierId, status: "RECEIVED", paymentStatus: { not: "PAID" } } }),
    prisma.$queryRaw<{ amount: string; count: number }[]>`
      SELECT coalesce(sum(grand_total - returned_amount - paid_amount + refunded_amount), 0)::text AS amount, count(*)::int AS count
        FROM purchase
       WHERE supplier_id = ${supplierId}::uuid AND status = 'RECEIVED' AND payment_status <> 'PAID' AND due_date < ${today}::date`,
    prisma.purchase.aggregate({ where: { supplierId, status: "RECEIVED" }, _sum: { grandTotal: true, returnedAmount: true }, _count: true }),
  ]);
  if (!supplier) throw new NotFoundError("Supplier");
  return {
    balance: balance.toFixed(2),
    openBills: open + (openingBalance && dec(openingBalance.paidAmount).lt(dec(openingBalance.amount)) ? 1 : 0),
    overdueAmount: dec(overdue[0]?.amount ?? 0).toFixed(2),
    overdueBills: overdue[0]?.count ?? 0,
    purchasesReceived: received._count,
    purchasedTotal: dec(received._sum.grandTotal ?? 0).minus(dec(received._sum.returnedAmount ?? 0)).toFixed(2),
    openingBalance,
  };
}
export type SupplierAccount = Awaited<ReturnType<typeof getSupplierAccount>>;

type LedgerRowRaw = {
  id: bigint;
  type: string;
  amount: string;
  balanceAfter: string;
  description: string;
  createdAt: Date;
  createdBy: string;
  purchaseId: string | null;
  purchaseNumber: string | null;
  paymentId: string | null;
  paymentNumber: string | null;
  returnId: string | null;
  returnNumber: string | null;
};

/** The supplier's account statement, newest first, with the balance after each entry. */
export async function listSupplierLedger(user: PermissionSubject, supplierId: string, query: { page: number; pageSize: number }) {
  requirePermission(user, "purchases.view");
  const [rows, countRows] = await Promise.all([
    prisma.$queryRaw<LedgerRowRaw[]>`
      SELECT e.id, e.type::text AS type, e.amount::text AS amount, e.description, e.created_at AS "createdAt",
             (sum(e.amount) OVER (ORDER BY e.id))::text AS "balanceAfter",
             u.full_name AS "createdBy",
             p.id::text AS "purchaseId", p.purchase_number AS "purchaseNumber",
             sp.id::text AS "paymentId", sp.payment_number AS "paymentNumber",
             pr.id::text AS "returnId", pr.return_number AS "returnNumber"
        FROM supplier_ledger_entry e
        JOIN user_profile u ON u.id = e.created_by_id
        LEFT JOIN purchase p ON p.id = e.purchase_id
        LEFT JOIN supplier_payment sp ON sp.id = e.supplier_payment_id
        LEFT JOIN purchase_return pr ON pr.id = e.purchase_return_id
       WHERE e.supplier_id = ${supplierId}::uuid
       ORDER BY e.id DESC
       LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
    prisma.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total FROM supplier_ledger_entry WHERE supplier_id = ${supplierId}::uuid`,
  ]);
  return {
    rows: rows.map((r) => ({ ...r, id: r.id.toString(), amount: dec(r.amount).toFixed(2), balanceAfter: dec(r.balanceAfter).toFixed(2) })),
    total: countRows[0]?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}
export type SupplierLedgerRow = Awaited<ReturnType<typeof listSupplierLedger>>["rows"][number];

export type PayableRow = {
  supplierId: string;
  code: string;
  name: string;
  phone: string | null;
  amountDue: string;
  overdueAmount: string;
  openBills: number;
  oldestDueDate: Date | null;
};

/** Suppliers the shop owes money to, most overdue first. */
export async function listPayables(user: PermissionSubject, query: { page: number; pageSize: number; q?: string; overdue?: boolean }) {
  requirePermission(user, "purchases.view");
  const localization = await getSetting("localization");
  const today = localDateString(new Date(), localization.timezone); // YYYY-MM-DD, compared as a SQL date
  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
  for (const token of searchTokens(query.q)) {
    conditions.push(Prisma.sql`(s.name ILIKE ${`%${token}%`} OR s.code ILIKE ${`%${token}%`})`);
  }
  const having = query.overdue ? Prisma.sql`HAVING sum(d.due) FILTER (WHERE d.due_date < ${today}::date) > 0` : Prisma.empty;
  const base = Prisma.sql`
    FROM (
      SELECT supplier_id, grand_total - returned_amount - paid_amount + refunded_amount AS due, due_date
        FROM purchase WHERE status = 'RECEIVED' AND payment_status <> 'PAID'
      UNION ALL
      SELECT supplier_id, amount - paid_amount, NULL::date FROM supplier_opening_balance WHERE voided_at IS NULL AND paid_amount < amount
    ) d
    JOIN supplier s ON s.id = d.supplier_id
    WHERE ${Prisma.join(conditions, " AND ")}
    GROUP BY s.id, s.code, s.name, s.phone
    ${having}`;
  const [rows, countRows] = await Promise.all([
    prisma.$queryRaw<(Omit<PayableRow, "amountDue" | "overdueAmount"> & { amountDue: string; overdueAmount: string })[]>`
      SELECT s.id::text AS "supplierId", s.code, s.name, s.phone,
             sum(d.due)::text AS "amountDue",
             coalesce(sum(d.due) FILTER (WHERE d.due_date < ${today}::date), 0)::text AS "overdueAmount",
             count(*)::int AS "openBills",
             min(d.due_date) AS "oldestDueDate"
      ${base}
      ORDER BY coalesce(sum(d.due) FILTER (WHERE d.due_date < ${today}::date), 0) DESC, sum(d.due) DESC, s.name, s.id
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
    prisma.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total FROM (SELECT s.id ${base}) x`,
  ]);
  return {
    rows: rows.map((r) => ({ ...r, amountDue: dec(r.amountDue).toFixed(2), overdueAmount: dec(r.overdueAmount).toFixed(2) })),
    total: countRows[0]?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Totals for the dashboard and the payables page header. */
export async function getPayablesSummary(user: PermissionSubject) {
  requirePermission(user, "purchases.view");
  const localization = await getSetting("localization");
  const today = localDateString(new Date(), localization.timezone); // YYYY-MM-DD, compared as a SQL date
  const [row] = await prisma.$queryRaw<{ owed: string; overdue: string; suppliers: number; overdueSuppliers: number; drafts: number }[]>`
    WITH d AS (
      SELECT supplier_id, grand_total - returned_amount - paid_amount + refunded_amount AS due, due_date
        FROM purchase WHERE status = 'RECEIVED' AND payment_status <> 'PAID'
      UNION ALL
      SELECT supplier_id, amount - paid_amount, NULL::date FROM supplier_opening_balance WHERE voided_at IS NULL AND paid_amount < amount
    )
    SELECT coalesce(sum(due), 0)::text AS owed,
           coalesce(sum(due) FILTER (WHERE due_date < ${today}::date), 0)::text AS overdue,
           count(DISTINCT supplier_id)::int AS suppliers,
           count(DISTINCT supplier_id) FILTER (WHERE due_date < ${today}::date)::int AS "overdueSuppliers",
           (SELECT count(*)::int FROM purchase WHERE status = 'DRAFT') AS drafts
      FROM d`;
  return {
    owed: dec(row.owed).toFixed(2),
    overdue: dec(row.overdue).toFixed(2),
    suppliers: row.suppliers,
    overdueSuppliers: row.overdueSuppliers,
    drafts: row.drafts,
  };
}
export type PayablesSummary = Awaited<ReturnType<typeof getPayablesSummary>>;
