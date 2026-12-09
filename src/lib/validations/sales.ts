import { z } from "zod";
import {
  dateOnly,
  isZeroText,
  money,
  optionalMoney,
  optionalPhone,
  optionalText,
  paginationQuery,
  positiveMoney,
  quantity,
  requiredText,
  uuid,
} from "./common";

/** Shared by the till, the return form and the tax settings (browser) and the API (server). */

/** Most products on one sale (keeps the sale transaction short). */
export const MAX_SALE_LINES = 200;
/** Most payments on one sale (e.g. part cash, part card). */
export const MAX_SALE_PAYMENTS = 5;

export const SALE_STATUSES = ["COMPLETED", "VOIDED"] as const;
export type SaleStatusValue = (typeof SALE_STATUSES)[number];

export const RETURN_CONDITIONS = ["SELLABLE", "DAMAGED"] as const;
export type ReturnConditionValue = (typeof RETURN_CONDITIONS)[number];

const nullableUuid = uuid.nullish().transform((v) => v ?? null);

// ── Sales ───────────────────────────────────────────────────────────────────

/**
 * One product on the bill. There is no price field: the server always charges the product's
 * current selling price (SAL-01). The cashier can only give a discount.
 */
export const saleLineSchema = z.object({
  productId: uuid,
  quantity,
  /** Discount on this line, as an amount (the till turns a typed % into an amount). */
  discount: optionalMoney,
});
export type SaleLineFormValue = z.input<typeof saleLineSchema>;

export const salePaymentSchema = z.object({
  paymentMethodId: uuid,
  /** The part of the bill this payment covers. */
  amount: positiveMoney,
  /** Cash only: what the customer handed over. The difference is the change. */
  tendered: optionalMoney,
  reference: optionalText(100),
});

export const saleCreateSchema = z
  .object({
    /** A registered customer, or null for a walk-in sale. */
    customerId: nullableUuid,
    walkInName: optionalText(100),
    walkInPhone: optionalPhone,
    /** Discount on the whole bill, as an amount. */
    discountAmount: optionalMoney,
    notes: optionalText(500),
    lines: z.array(saleLineSchema).min(1, "Add at least one product").max(MAX_SALE_LINES, `At most ${MAX_SALE_LINES} products per sale`),
    payments: z.array(salePaymentSchema).max(MAX_SALE_PAYMENTS, `At most ${MAX_SALE_PAYMENTS} payments`).default([]),
    /**
     * Put what the payments don't cover on the customer's account (a credit sale, CRD-03). Must be
     * asked for explicitly, so a payment the cashier forgot to enter never becomes credit by accident.
     */
    onAccount: z.boolean().default(false),
    /** Needed (with credit.override) to sell beyond the credit limit or with overdue invoices. Audit-logged. */
    creditOverrideReason: optionalText(200),
    /**
     * The total the cashier saw. Not used to compute anything: if the server's total differs (a
     * price changed meanwhile), the sale is refused so the customer is never charged a surprise.
     */
    expectedTotal: money.nullish().transform((v) => v ?? null),
    idempotencyKey: uuid,
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.lines.forEach((line, i) => {
      if (seen.has(line.productId)) {
        ctx.addIssue({ code: "custom", path: ["lines", i, "productId"], message: "This product is already on the bill: change the quantity instead" });
      }
      seen.add(line.productId);
      if (isZeroText(line.quantity)) ctx.addIssue({ code: "custom", path: ["lines", i, "quantity"], message: "Enter a quantity above 0" });
    });
    value.payments.forEach((p, i) => {
      if (p.tendered !== null && Number(p.tendered) < Number(p.amount)) {
        ctx.addIssue({ code: "custom", path: ["payments", i, "tendered"], message: "The amount handed over is less than this payment" });
      }
    });
    if (value.onAccount && !value.customerId) {
      ctx.addIssue({ code: "custom", path: ["customerId"], message: "Choose a registered customer to sell on account" });
    }
    if (value.customerId && (value.walkInName || value.walkInPhone)) {
      ctx.addIssue({ code: "custom", path: ["walkInName"], message: "Walk-in details are only for sales without a customer" });
    }
    // Discounts are checked against prices on the server (and in the till's preview): the
    // prices aren't part of the request.
  });
export type SaleCreateInput = z.infer<typeof saleCreateSchema>;
export type SaleCreateFormValues = z.input<typeof saleCreateSchema>;

export const SALE_PAYMENT_FILTERS = ["UNPAID", "PARTIALLY_PAID", "PAID", "OVERDUE"] as const;

export const saleListQuery = paginationQuery.extend({
  status: z.enum(SALE_STATUSES).optional().catch(undefined),
  /** Payment state of completed sales; OVERDUE = still owed after the due date. */
  payment: z.enum(SALE_PAYMENT_FILTERS).optional().catch(undefined),
  /** Calendar days in the shop's timezone, inclusive. */
  from: dateOnly.optional().catch(undefined),
  to: dateOnly.optional().catch(undefined),
  customerId: uuid.optional().catch(undefined),
  soldById: uuid.optional().catch(undefined),
});
export type SaleListQuery = z.infer<typeof saleListQuery>;

/** Product search at the till: ?q=words (name, SKU, part number, brand, vehicle) or ?ids=a,b,c. */
export const saleLookupQuery = z.object({
  q: z.string().trim().max(100).optional(),
  ids: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").filter(Boolean).slice(0, MAX_SALE_LINES) : []))
    .pipe(z.array(uuid)),
});

// ── Customer returns ────────────────────────────────────────────────────────

export const salesReturnSchema = z
  .object({
    saleId: uuid,
    reason: requiredText(200, "Reason"),
    notes: optionalText(1000),
    idempotencyKey: uuid,
    lines: z
      .array(z.object({ saleItemId: uuid, quantity, condition: z.enum(RETURN_CONDITIONS) }))
      .min(1, "Enter a quantity for at least one product")
      .max(MAX_SALE_LINES),
    /** How the money goes back to the customer (needed when there is something to refund). */
    refund: z
      .object({ paymentMethodId: uuid, reference: optionalText(100) })
      .nullish()
      .transform((v) => v ?? null),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.lines.forEach((line, i) => {
      if (seen.has(line.saleItemId)) ctx.addIssue({ code: "custom", path: ["lines", i, "quantity"], message: "This line is listed twice" });
      seen.add(line.saleItemId);
      if (isZeroText(line.quantity)) ctx.addIssue({ code: "custom", path: ["lines", i, "quantity"], message: "Enter a quantity above 0" });
    });
  });
export type SalesReturnInput = z.infer<typeof salesReturnSchema>;

export const salesReturnListQuery = paginationQuery.extend({
  customerId: uuid.optional().catch(undefined),
  from: dateOnly.optional().catch(undefined),
  to: dateOnly.optional().catch(undefined),
});
export type SalesReturnListQuery = z.infer<typeof salesReturnListQuery>;

// ── Tax rates ───────────────────────────────────────────────────────────────

export const taxRateInputSchema = z
  .object({
    name: requiredText(60, "Name"),
    /** Percent with up to 2 decimals, 0–100. */
    rate: z
      .string()
      .trim()
      .regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a percentage like 18 or 2.5")
      .refine((v) => Number(v) <= 100, "At most 100%"),
    isDefault: z.boolean().default(false),
    isActive: z.boolean().default(true),
  })
  .refine((v) => !v.isDefault || v.isActive, { path: ["isActive"], message: "The default rate must be active" });
export type TaxRateInput = z.infer<typeof taxRateInputSchema>;
export type TaxRateFormValues = z.input<typeof taxRateInputSchema>;

// ── Till product browser ────────────────────────────────────────────────────

export const POS_CATALOG_SORTS = ["popular", "name", "price_asc", "price_desc", "stock"] as const;
export type PosCatalogSort = (typeof POS_CATALOG_SORTS)[number];
export const POS_CATALOG_PAGE_SIZE = 24;

/**
 * The product grid at the till: words (as the search box), filters and a sort, one page at a time.
 * A bad parameter falls back to its default rather than failing, like the list pages.
 */
export const posCatalogQuery = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  categoryId: uuid.optional().catch(undefined),
  brandId: uuid.optional().catch(undefined),
  makeId: uuid.optional().catch(undefined),
  modelId: uuid.optional().catch(undefined),
  year: z.coerce.number().int().min(1900).max(2100).optional().catch(undefined),
  inStock: z
    .enum(["true", "false"])
    .optional()
    .catch(undefined)
    .transform((v) => v === "true"),
  sort: z.enum(POS_CATALOG_SORTS).default("popular").catch("popular"),
  page: z.coerce.number().int().min(1).max(10_000).default(1).catch(1),
  pageSize: z.coerce.number().int().min(6).max(60).default(POS_CATALOG_PAGE_SIZE).catch(POS_CATALOG_PAGE_SIZE),
});
export type PosCatalogQuery = z.infer<typeof posCatalogQuery>;
