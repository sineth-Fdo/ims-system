import { z } from "zod";
import { dateOnly, money, optionalDateOnly, optionalText, paginationQuery, positiveMoney, uuid } from "./common";

/** Customer credit: payments, opening balances, statements and receivables (browser and API). */

export const CUSTOMER_PAYMENT_STATUSES = ["POSTED", "VOIDED"] as const;

export const customerPaymentAllocationSchema = z
  .object({
    saleId: uuid.nullish().transform((v) => v ?? null),
    openingBalanceId: uuid.nullish().transform((v) => v ?? null),
    amount: money,
  })
  .refine((a) => (a.saleId === null) !== (a.openingBalanceId === null), "Each line pays either an invoice or the opening balance");

export const customerPaymentSchema = z
  .object({
    customerId: uuid,
    amount: positiveMoney,
    paymentMethodId: uuid,
    receivedOn: dateOnly,
    reference: optionalText(100),
    notes: optionalText(1000),
    idempotencyKey: uuid,
    /** Empty: the payment goes to the oldest open invoices first (CRD-04). */
    allocations: z.array(customerPaymentAllocationSchema).max(500).default([]),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.allocations.forEach((a, i) => {
      const key = a.saleId ?? `opening:${a.openingBalanceId}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["allocations", i, "amount"], message: "This invoice is listed twice" });
      seen.add(key);
    });
  });
export type CustomerPaymentInput = z.infer<typeof customerPaymentSchema>;
export type CustomerPaymentFormValues = z.input<typeof customerPaymentSchema>;

export const customerPaymentListQuery = paginationQuery.extend({
  customerId: uuid.optional().catch(undefined),
  status: z.enum(CUSTOMER_PAYMENT_STATUSES).optional().catch(undefined),
  from: dateOnly.optional().catch(undefined),
  to: dateOnly.optional().catch(undefined),
});
export type CustomerPaymentListQuery = z.infer<typeof customerPaymentListQuery>;

export const customerOpeningBalanceSchema = z
  .object({
    amount: positiveMoney,
    asOfDate: dateOnly,
    /** Blank: as of date + the customer's credit days. */
    dueDate: optionalDateOnly,
    notes: optionalText(500),
  })
  .refine((v) => v.dueDate === null || v.dueDate >= v.asOfDate, { path: ["dueDate"], message: "The due date can't be before the as of date" });
export type CustomerOpeningBalanceInput = z.infer<typeof customerOpeningBalanceSchema>;
export type CustomerOpeningBalanceFormValues = z.input<typeof customerOpeningBalanceSchema>;

/** Account statement for a date range (shop calendar days, inclusive). Blank: the last 90 days. */
export const customerStatementQuery = z.object({
  from: dateOnly.optional().catch(undefined),
  to: dateOnly.optional().catch(undefined),
});
export type CustomerStatementQuery = z.infer<typeof customerStatementQuery>;

export const AGEING_BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "d90_plus"] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

export const receivablesQuery = paginationQuery.extend({
  overdue: z
    .enum(["1", "true"])
    .optional()
    .catch(undefined)
    .transform((v) => v !== undefined),
});
export type ReceivablesQuery = z.infer<typeof receivablesQuery>;
