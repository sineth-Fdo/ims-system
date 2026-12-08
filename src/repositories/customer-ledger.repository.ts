import "server-only";
import type { Db, TxClient } from "@/lib/prisma";
import type { CustomerLedgerType } from "@/generated/prisma/enums";
import { dec, roundMoney, type Decimal, type DecimalInput } from "@/lib/money";

/**
 * The customer account (docs/DATABASE_DESIGN.md §3.9, BUSINESS_RULES CRD-01). Every change in what
 * a customer owes is one append-only row here, written in the same transaction as the document that
 * caused it. Balance = Σ amount (+ the customer owes more, − they owe less). It is never stored.
 *
 * Callers lock the customer row (lockCustomer) first in every transaction that changes what that
 * customer owes, so sales, payments, returns and voids for one customer run one at a time and the
 * credit-limit check always sees the latest balance. Lock order: customer → sale(s) → products →
 * inventory levels.
 */

/** Which way each entry moves the balance. The database CHECK enforces the same signs. */
export const CUSTOMER_LEDGER_SIGN: Record<CustomerLedgerType, 1 | -1> = {
  OPENING_BALANCE: 1,
  OPENING_BALANCE_VOID: -1,
  SALE: 1,
  SALE_PAYMENT: -1,
  SALE_VOID: -1,
  SALE_VOID_REFUND: 1,
  PAYMENT: -1,
  PAYMENT_VOID: 1,
  RETURN: -1,
  REFUND: 1,
};

export type CustomerLedgerSource = { saleId: string } | { customerPaymentId: string } | { salesReturnId: string } | { openingBalanceId: string };

export async function postCustomerEntry(
  tx: TxClient,
  entry: { customerId: string; type: CustomerLedgerType; amount: DecimalInput; source: CustomerLedgerSource; description: string; createdById: string },
): Promise<void> {
  const amount = roundMoney(dec(entry.amount).abs());
  if (amount.isZero()) return; // nothing changes hands (e.g. a free item returned)
  await tx.customerLedgerEntry.create({
    data: {
      customerId: entry.customerId,
      type: entry.type,
      amount: amount.times(CUSTOMER_LEDGER_SIGN[entry.type]).toString(),
      ...entry.source,
      description: entry.description.slice(0, 300),
      createdById: entry.createdById,
    },
  });
}

export type LockedCustomer = { id: string; name: string; isActive: boolean; creditLimit: string | null; creditDays: number | null };

/** Lock the customer for the rest of the transaction. Returns null if it doesn't exist. */
export async function lockCustomer(tx: TxClient, customerId: string): Promise<LockedCustomer | null> {
  const rows = await tx.$queryRaw<LockedCustomer[]>`
    SELECT id::text AS id, name, is_active AS "isActive", credit_limit::text AS "creditLimit", credit_days AS "creditDays"
      FROM customer WHERE id = ${customerId}::uuid FOR UPDATE`;
  return rows[0] ?? null;
}

export async function customerBalance(db: Db, customerId: string): Promise<Decimal> {
  const rows = await db.$queryRaw<{ balance: string }[]>`
    SELECT coalesce(sum(amount), 0)::text AS balance FROM customer_ledger_entry WHERE customer_id = ${customerId}::uuid`;
  return dec(rows[0]?.balance ?? 0);
}

/**
 * Open amounts of a customer's invoices (credit sales and the opening balance). `today` is the
 * shop's calendar date (YYYY-MM-DD): an invoice is overdue when something is still owed after its
 * due date (CRD-05).
 */
export async function customerDue(db: Db, customerId: string, today: string): Promise<{ due: Decimal; overdue: Decimal; overdueInvoices: number; oldestOverdue: Date | null }> {
  const [row] = await db.$queryRaw<{ due: string; overdue: string; overdueInvoices: number; oldestOverdue: Date | null }[]>`
    WITH d AS (
      SELECT grand_total - returned_amount - paid_amount + refunded_amount AS due, due_date
        FROM sale WHERE customer_id = ${customerId}::uuid AND status = 'COMPLETED' AND payment_status <> 'PAID'
      UNION ALL
      SELECT amount - paid_amount, due_date FROM customer_opening_balance
       WHERE customer_id = ${customerId}::uuid AND voided_at IS NULL AND paid_amount < amount
    )
    SELECT coalesce(sum(due), 0)::text AS due,
           coalesce(sum(due) FILTER (WHERE due_date < ${today}::date), 0)::text AS overdue,
           count(*) FILTER (WHERE due > 0 AND due_date < ${today}::date)::int AS "overdueInvoices",
           min(due_date) FILTER (WHERE due > 0 AND due_date < ${today}::date) AS "oldestOverdue"
      FROM d`;
  return { due: dec(row.due), overdue: dec(row.overdue), overdueInvoices: row.overdueInvoices, oldestOverdue: row.oldestOverdue };
}

export type CustomerBalanceMismatch = { customerId: string; ledgerBalance: string; documentBalance: string };

/**
 * Reconciliation: for every customer, the account balance (Σ ledger) must equal what the documents
 * say is owed: Σ (grand total − returned − paid + refunded) over their completed sales, plus the
 * unpaid part of the active opening balance. Returns the customers where they differ (empty = all agree).
 */
export async function findCustomerBalanceMismatches(db: Db, customerIds?: string[]): Promise<CustomerBalanceMismatch[]> {
  const ids = customerIds ?? null;
  return db.$queryRaw<CustomerBalanceMismatch[]>`
    WITH ledger AS (
      SELECT customer_id, sum(amount) AS balance FROM customer_ledger_entry
       WHERE ${ids}::uuid[] IS NULL OR customer_id = ANY(${ids}::uuid[])
       GROUP BY customer_id
    ), documents AS (
      SELECT customer_id, sum(due) AS balance FROM (
        SELECT customer_id, grand_total - returned_amount - paid_amount + refunded_amount AS due
          FROM sale WHERE status = 'COMPLETED' AND customer_id IS NOT NULL
        UNION ALL
        SELECT customer_id, amount - paid_amount FROM customer_opening_balance WHERE voided_at IS NULL
      ) d
       WHERE ${ids}::uuid[] IS NULL OR customer_id = ANY(${ids}::uuid[])
       GROUP BY customer_id
    )
    SELECT customer_id::text AS "customerId",
           coalesce(ledger.balance, 0)::text AS "ledgerBalance",
           coalesce(documents.balance, 0)::text AS "documentBalance"
      FROM ledger FULL JOIN documents USING (customer_id)
     WHERE coalesce(ledger.balance, 0) <> coalesce(documents.balance, 0)`;
}
