import { z } from "zod";
import { isDateOnly } from "@/lib/dates";
import { purchaseTotalsProblems } from "@/lib/purchases/totals";
import { money, optionalMoney, optionalText, paginationQuery, quantity, requiredText, uuid } from "./common";
import { unitCost } from "./inventory";

/** Shared by the purchase, payment and return forms (browser) and the API (server). */

export const PURCHASE_STATUSES = ["DRAFT", "RECEIVED", "CANCELLED"] as const;
export const PAYMENT_STATUSES = ["UNPAID", "PARTIALLY_PAID", "PAID"] as const;
export type PurchaseStatusValue = (typeof PURCHASE_STATUSES)[number];
export type PaymentStatusValue = (typeof PAYMENT_STATUSES)[number];

/** Most lines one purchase may carry (keeps the receiving transaction short). */
export const MAX_PURCHASE_LINES = 200;
export const MAX_PURCHASE_CHARGES = 10;

export const dateOnly = z
  .string()
  .trim()
  .refine(isDateOnly, "Enter a date like 2026-12-31");

export const optionalDateOnly = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .pipe(dateOnly.nullable());

const isZero = (v: string) => /^0*(\.0*)?$/.test(v);

/** A money amount above zero (payments, opening balances). */
export const positiveMoney = money.refine((v) => !isZero(v), "Enter an amount above 0");

// ── Purchases ───────────────────────────────────────────────────────────────

export const purchaseLineSchema = z.object({
  productId: uuid,
  quantity,
  /** Supplier's price per unit, before discounts. */
  unitCost,
  /** Discount on this line, as an amount. */
  discount: optionalMoney,
});
export type PurchaseLineInput = z.infer<typeof purchaseLineSchema>;

export const purchaseChargeSchema = z.object({
  description: requiredText(100, "Description"),
  amount: positiveMoney,
});

const purchaseFields = z.object({
  supplierId: uuid,
  supplierInvoiceNumber: optionalText(50),
  supplierInvoiceDate: optionalDateOnly,
  /** Blank: set on receipt from the supplier's payment terms. */
  dueDate: optionalDateOnly,
  discountAmount: optionalMoney,
  taxAmount: optionalMoney,
  notes: optionalText(1000),
  charges: z.array(purchaseChargeSchema).max(MAX_PURCHASE_CHARGES, `At most ${MAX_PURCHASE_CHARGES} charges`).default([]),
  lines: z
    .array(purchaseLineSchema)
    .min(1, "Add at least one product")
    .max(MAX_PURCHASE_LINES, `At most ${MAX_PURCHASE_LINES} products per purchase`),
});

function checkPurchase(value: z.infer<typeof purchaseFields>, ctx: z.RefinementCtx) {
  const seen = new Set<string>();
  value.lines.forEach((line, i) => {
    if (seen.has(line.productId)) {
      ctx.addIssue({ code: "custom", path: ["lines", i, "productId"], message: "This product is already on the purchase: change the quantity instead" });
    }
    seen.add(line.productId);
    if (isZero(line.quantity)) ctx.addIssue({ code: "custom", path: ["lines", i, "quantity"], message: "Enter a quantity above 0" });
  });
  // (zod runs this only when every field parsed, so the numbers are well-formed here.)
  if (value.lines.some((l) => isZero(l.quantity))) return;
  for (const problem of purchaseTotalsProblems(value)) {
    if (problem.kind === "line_discount") {
      ctx.addIssue({ code: "custom", path: ["lines", problem.index, "discount"], message: "The discount is more than the line's value" });
    } else {
      ctx.addIssue({ code: "custom", path: ["discountAmount"], message: "The discount is more than the bill's total" });
    }
  }
}

/** Creating a draft. The form sends a fresh idempotency key, so a double submit creates one draft. */
export const purchaseCreateSchema = purchaseFields.extend({ idempotencyKey: uuid }).superRefine(checkPurchase);
export type PurchaseCreateInput = z.infer<typeof purchaseCreateSchema>;
export type PurchaseFormValues = z.input<typeof purchaseCreateSchema>;

/** Editing a draft: the whole draft is sent and replaces the previous one. */
export const purchaseUpdateSchema = purchaseFields.superRefine(checkPurchase);
export type PurchaseUpdateInput = z.infer<typeof purchaseUpdateSchema>;

/** A payment made at the moment the goods are received. */
export const paymentAtReceiptSchema = z.object({
  amount: positiveMoney,
  paymentMethodId: uuid,
  reference: optionalText(100),
});

export const receivePurchaseSchema = z.object({
  payment: paymentAtReceiptSchema.nullish().transform((v) => v ?? null),
});
export type ReceivePurchaseInput = z.infer<typeof receivePurchaseSchema>;

export const reasonSchema = z.object({ reason: requiredText(200, "Reason") });
export type ReasonInput = z.infer<typeof reasonSchema>;

export const purchaseListQuery = paginationQuery.extend({
  status: z.enum(PURCHASE_STATUSES).optional().catch(undefined),
  payment: z.enum([...PAYMENT_STATUSES, "OVERDUE"] as const).optional().catch(undefined),
  supplierId: uuid.optional().catch(undefined),
});
export type PurchaseListQuery = z.infer<typeof purchaseListQuery>;

// ── Supplier payments ───────────────────────────────────────────────────────

export const paymentAllocationSchema = z
  .object({
    purchaseId: uuid.nullish().transform((v) => v ?? null),
    openingBalanceId: uuid.nullish().transform((v) => v ?? null),
    amount: money,
  })
  .refine((a) => (a.purchaseId === null) !== (a.openingBalanceId === null), "Each line pays either a purchase or the opening balance");

export const supplierPaymentSchema = z
  .object({
    supplierId: uuid,
    amount: positiveMoney,
    paymentMethodId: uuid,
    paidOn: dateOnly,
    reference: optionalText(100),
    notes: optionalText(1000),
    idempotencyKey: uuid,
    /** Empty: the payment is applied to the oldest unpaid bills first. */
    allocations: z.array(paymentAllocationSchema).max(500).default([]),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.allocations.forEach((a, i) => {
      const key = a.purchaseId ?? `opening:${a.openingBalanceId}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["allocations", i, "amount"], message: "This bill is listed twice" });
      seen.add(key);
    });
  });
export type SupplierPaymentInput = z.infer<typeof supplierPaymentSchema>;
export type SupplierPaymentFormValues = z.input<typeof supplierPaymentSchema>;

export const supplierPaymentListQuery = paginationQuery.extend({
  supplierId: uuid.optional().catch(undefined),
  status: z.enum(["POSTED", "VOIDED"]).optional().catch(undefined),
});
export type SupplierPaymentListQuery = z.infer<typeof supplierPaymentListQuery>;

export const openingBalanceSchema = z.object({
  amount: positiveMoney,
  asOfDate: dateOnly,
  notes: optionalText(500),
});
export type OpeningBalanceInput = z.infer<typeof openingBalanceSchema>;

// ── Purchase returns ────────────────────────────────────────────────────────

export const RETURN_LOCATIONS = ["MAIN", "DAMAGED"] as const;

export const purchaseReturnSchema = z
  .object({
    purchaseId: uuid,
    /** Take the goods from the shop floor (MAIN) or from damaged stock. */
    from: z.enum(RETURN_LOCATIONS),
    reason: requiredText(200, "Reason"),
    notes: optionalText(1000),
    idempotencyKey: uuid,
    lines: z
      .array(z.object({ purchaseItemId: uuid, quantity }))
      .min(1, "Enter a quantity for at least one product")
      .max(MAX_PURCHASE_LINES),
    /** Needed when the goods were already paid for and the supplier pays the money back. */
    refund: z
      .object({ paymentMethodId: uuid, reference: optionalText(100) })
      .nullish()
      .transform((v) => v ?? null),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.lines.forEach((line, i) => {
      if (seen.has(line.purchaseItemId)) ctx.addIssue({ code: "custom", path: ["lines", i, "quantity"], message: "This line is listed twice" });
      seen.add(line.purchaseItemId);
      if (isZero(line.quantity)) ctx.addIssue({ code: "custom", path: ["lines", i, "quantity"], message: "Enter a quantity above 0" });
    });
  });
export type PurchaseReturnInput = z.infer<typeof purchaseReturnSchema>;
export type PurchaseReturnFormValues = z.input<typeof purchaseReturnSchema>;

export const purchaseReturnListQuery = paginationQuery.extend({
  supplierId: uuid.optional().catch(undefined),
});
export type PurchaseReturnListQuery = z.infer<typeof purchaseReturnListQuery>;

/** Product picker on the purchase form. */
export const purchaseLookupQuery = z.object({
  q: z.string().trim().max(100).optional(),
  ids: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").filter(Boolean).slice(0, MAX_PURCHASE_LINES) : []))
    .pipe(z.array(uuid)),
});

// ── Supplier account ────────────────────────────────────────────────────────

export const supplierLedgerQuery = paginationQuery.omit({ q: true });
export type SupplierLedgerQuery = z.infer<typeof supplierLedgerQuery>;

export const payablesQuery = paginationQuery.extend({
  overdue: z
    .enum(["1", "true"])
    .optional()
    .catch(undefined)
    .transform((v) => v !== undefined),
});
export type PayablesQuery = z.infer<typeof payablesQuery>;
