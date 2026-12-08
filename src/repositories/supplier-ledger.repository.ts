import "server-only";
import type { Db, TxClient } from "@/lib/prisma";
import type { SupplierLedgerType } from "@/generated/prisma/enums";
import { dec, roundMoney, type Decimal, type DecimalInput } from "@/lib/money";

/**
 * The supplier account (docs/DATABASE_DESIGN.md §3.7). Every change in what the shop owes a
 * supplier is one append-only row here, written in the same transaction as the document that
 * caused it. Balance = Σ amount (+ the shop owes more, − it owes less).
 *
 * Callers lock the supplier row (lockSupplier) first in every transaction that changes money
 * owed to that supplier, so receipts, payments, returns and voids for one supplier run one at a
 * time and always see each other's results.
 */

/** Which way each entry moves the balance. The database CHECK enforces the same signs. */
export const SUPPLIER_LEDGER_SIGN: Record<SupplierLedgerType, 1 | -1> = {
  OPENING_BALANCE: 1,
  OPENING_BALANCE_VOID: -1,
  PURCHASE: 1,
  PAYMENT: -1,
  PAYMENT_VOID: 1,
  RETURN: -1,
  REFUND: 1,
};

export type LedgerSource = { purchaseId: string } | { supplierPaymentId: string } | { purchaseReturnId: string } | { openingBalanceId: string };

export async function postSupplierEntry(
  tx: TxClient,
  entry: { supplierId: string; type: SupplierLedgerType; amount: DecimalInput; source: LedgerSource; description: string; createdById: string },
): Promise<void> {
  const amount = roundMoney(dec(entry.amount).abs());
  if (amount.isZero()) return; // nothing changes hands (e.g. a free-of-charge delivery)
  await tx.supplierLedgerEntry.create({
    data: {
      supplierId: entry.supplierId,
      type: entry.type,
      amount: amount.times(SUPPLIER_LEDGER_SIGN[entry.type]).toString(),
      ...entry.source,
      description: entry.description.slice(0, 300),
      createdById: entry.createdById,
    },
  });
}

/** Lock the supplier for the rest of the transaction. Returns null if it doesn't exist. */
export async function lockSupplier(tx: TxClient, supplierId: string): Promise<{ id: string; name: string; isActive: boolean; paymentTermsDays: number | null } | null> {
  const rows = await tx.$queryRaw<{ id: string; name: string; isActive: boolean; paymentTermsDays: number | null }[]>`
    SELECT id::text AS id, name, is_active AS "isActive", payment_terms_days AS "paymentTermsDays"
      FROM supplier WHERE id = ${supplierId}::uuid FOR UPDATE`;
  return rows[0] ?? null;
}

export async function supplierBalance(db: Db, supplierId: string): Promise<Decimal> {
  const rows = await db.$queryRaw<{ balance: string }[]>`
    SELECT coalesce(sum(amount), 0)::text AS balance FROM supplier_ledger_entry WHERE supplier_id = ${supplierId}::uuid`;
  return dec(rows[0]?.balance ?? 0);
}

export type SupplierBalanceMismatch = { supplierId: string; ledgerBalance: string; documentBalance: string };

/**
 * Reconciliation: for every supplier, the account balance (Σ ledger) must equal what the documents
 * say is owed: Σ (grand total − returned − paid + refunded) over received purchases, plus the unpaid
 * part of the active opening balance. Returns the suppliers where they differ (empty = all agree).
 */
export async function findSupplierBalanceMismatches(db: Db, supplierIds?: string[]): Promise<SupplierBalanceMismatch[]> {
  const ids = supplierIds ?? null;
  return db.$queryRaw<SupplierBalanceMismatch[]>`
    WITH ledger AS (
      SELECT supplier_id, sum(amount) AS balance FROM supplier_ledger_entry
       WHERE ${ids}::uuid[] IS NULL OR supplier_id = ANY(${ids}::uuid[])
       GROUP BY supplier_id
    ), documents AS (
      SELECT supplier_id, sum(due) AS balance FROM (
        SELECT supplier_id, grand_total - returned_amount - paid_amount + refunded_amount AS due
          FROM purchase WHERE status = 'RECEIVED'
        UNION ALL
        SELECT supplier_id, amount - paid_amount FROM supplier_opening_balance WHERE voided_at IS NULL
      ) d
       WHERE ${ids}::uuid[] IS NULL OR supplier_id = ANY(${ids}::uuid[])
       GROUP BY supplier_id
    )
    SELECT supplier_id::text AS "supplierId",
           coalesce(ledger.balance, 0)::text AS "ledgerBalance",
           coalesce(documents.balance, 0)::text AS "documentBalance"
      FROM ledger FULL JOIN documents USING (supplier_id)
     WHERE coalesce(ledger.balance, 0) <> coalesce(documents.balance, 0)`;
}
