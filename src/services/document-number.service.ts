import "server-only";
import type { Db } from "@/lib/prisma";
import { localYear } from "@/lib/dates";
import { formatDocumentNumber } from "@/lib/document-number-format";
import { takeNextSequenceValue } from "@/repositories/sequence.repository";
import { getSetting } from "./settings.service";

/** Document types and the numbering-setting field that holds each prefix. */
const PREFIX_FIELD = {
  SALE: "salePrefix",
  PURCHASE: "purchasePrefix",
  SALES_RETURN: "salesReturnPrefix",
  PURCHASE_RETURN: "purchaseReturnPrefix",
  CUSTOMER_RECEIPT: "customerReceiptPrefix",
  SUPPLIER_PAYMENT: "supplierPaymentPrefix",
  ADJUSTMENT: "adjustmentPrefix",
} as const;

export type DocumentType = keyof typeof PREFIX_FIELD;

/**
 * Next human-readable number for a document, e.g. INV-2026-000123.
 * Call it INSIDE the transaction that creates the document (pass `tx`).
 */
export async function nextDocumentNumber(tx: Db, type: DocumentType, now = new Date()): Promise<string> {
  // Sequential on purpose: a transaction has a single connection.
  const numbering = await getSetting("numbering", tx);
  const localization = await getSetting("localization", tx);
  const period = numbering.yearlyReset ? String(localYear(now, localization.timezone)) : null;
  const value = await takeNextSequenceValue(tx, type, period ?? "ALL");
  return formatDocumentNumber(numbering[PREFIX_FIELD[type]], period, value, numbering.padding);
}
