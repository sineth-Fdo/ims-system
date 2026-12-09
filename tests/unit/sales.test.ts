import { describe, expect, it } from "vitest";
import { dec } from "@/lib/money";
import {
  computeSaleTotals,
  discountLimitViolations,
  effectiveDiscountPercent,
  lineTax,
  percentOf,
  returnLineValue,
  saleDue,
  salePaymentStatus,
  saleTotalsProblems,
} from "@/lib/sales/totals";
import { posCatalogQuery, saleCreateSchema, salesReturnSchema, taxRateInputSchema } from "@/lib/validations/sales";

const s = (d: { toString(): string }) => d.toString();
const P = "11111111-1111-4111-8111-111111111111";
const Q = "22222222-2222-4222-8222-222222222222";
const KEY = "33333333-3333-4333-8333-333333333333";

describe("sale totals", () => {
  it("adds lines with no tax or discount", () => {
    const t = computeSaleTotals({ lines: [{ quantity: "2", unitPrice: "1500" }, { quantity: "3", unitPrice: "75.50" }], pricesIncludeTax: true });
    expect([t.subtotal, t.discountTotal, t.taxTotal, t.grandTotal].map(s)).toEqual(["3226.5", "0", "0", "3226.5"]);
  });

  it("rounds each line to the cent and makes the bill the sum of its lines", () => {
    const t = computeSaleTotals({ lines: [{ quantity: "1.333", unitPrice: "10.01" }, { quantity: "0.5", unitPrice: "0.99" }], pricesIncludeTax: true });
    expect(t.lines.map((l) => s(l.gross))).toEqual(["13.34", "0.5"]); // 13.34333 and 0.495 (half up)
    expect(s(t.grandTotal)).toBe("13.84");
  });

  it("shares a bill discount by value in whole cents that add up exactly", () => {
    const t = computeSaleTotals({
      lines: [{ quantity: "1", unitPrice: "100", discount: "3" }, { quantity: "1", unitPrice: "33.33" }, { quantity: "1", unitPrice: "66.67" }],
      discountAmount: "5",
      pricesIncludeTax: true,
    });
    const shares = t.lines.map((l) => l.billDiscountShare);
    expect(s(shares.reduce((a, b) => a.plus(b), dec(0)))).toBe("5");
    expect(shares.every((x) => x.decimalPlaces() <= 2)).toBe(true);
    expect(s(t.discountTotal)).toBe("8");
    expect(s(t.grandTotal)).toBe("192");
  });

  it("works tax out of inclusive prices and adds it to exclusive ones", () => {
    const inc = computeSaleTotals({ lines: [{ quantity: "1", unitPrice: "1180", taxRate: "18" }], pricesIncludeTax: true });
    expect([inc.taxTotal, inc.grandTotal].map(s)).toEqual(["180", "1180"]);
    const exc = computeSaleTotals({ lines: [{ quantity: "1", unitPrice: "1180", taxRate: "18" }], pricesIncludeTax: false });
    expect([exc.taxTotal, exc.grandTotal].map(s)).toEqual(["212.4", "1392.4"]);
    // Tax is on the discounted amount.
    const disc = computeSaleTotals({ lines: [{ quantity: "1", unitPrice: "1000", discount: "100", taxRate: "10" }], pricesIncludeTax: false });
    expect([disc.taxTotal, disc.grandTotal].map(s)).toEqual(["90", "990"]);
  });

  it("charges no tax at a 0% rate or on a free line", () => {
    expect(s(lineTax(dec(100), dec(0), true))).toBe("0");
    expect(s(lineTax(dec(0), dec(18), false))).toBe("0");
    expect(s(lineTax(dec("99.99"), dec(15), true))).toBe("13.04"); // 99.99 × 15 / 115 = 13.0422
  });

  it("reports discounts larger than what they discount", () => {
    expect(saleTotalsProblems({ lines: [{ quantity: "1", unitPrice: "10", discount: "11" }], pricesIncludeTax: true })).toEqual([{ kind: "line_discount", index: 0 }]);
    expect(saleTotalsProblems({ lines: [{ quantity: "1", unitPrice: "10", discount: "4" }], discountAmount: "7", pricesIncludeTax: true })).toEqual([{ kind: "bill_discount" }]);
    expect(() => computeSaleTotals({ lines: [{ quantity: "1", unitPrice: "10", discount: "11" }], pricesIncludeTax: true })).toThrow();
    // A whole bill discounted to zero is allowed.
    expect(s(computeSaleTotals({ lines: [{ quantity: "1", unitPrice: "10" }], discountAmount: "10", pricesIncludeTax: true }).grandTotal)).toBe("0");
  });
});

describe("discount limit", () => {
  const line = (price: string, discount?: string) => ({ quantity: "1", unitPrice: price, discount });

  it("allows exactly the limit and one cent of rounding slack", () => {
    expect(discountLimitViolations({ lines: [line("1000", "100")], pricesIncludeTax: true }, 10)).toEqual([]);
    expect(discountLimitViolations({ lines: [line("999.99", "100")], pricesIncludeTax: true }, 10)).toEqual([]);
    expect(discountLimitViolations({ lines: [line("1000", "100.02")], pricesIncludeTax: true }, 10)).toEqual([0]);
  });

  it("counts each line's share of the bill discount", () => {
    // 10% on the bill: every line gets exactly 10%, none is over.
    expect(discountLimitViolations({ lines: [line("100"), line("33.33"), line("66.67")], discountAmount: "20", pricesIncludeTax: true }, 10)).toEqual([]);
    // A line already at 10% plus its share of a bill discount is over; the undiscounted line isn't.
    expect(discountLimitViolations({ lines: [line("1000", "100"), line("1000")], discountAmount: "100", pricesIncludeTax: true }, 10)).toEqual([0]);
  });

  it("allows no discount at a 0% limit", () => {
    expect(discountLimitViolations({ lines: [line("10", "0.02")], pricesIncludeTax: true }, 0)).toEqual([0]);
    expect(discountLimitViolations({ lines: [line("10")], pricesIncludeTax: true }, 0)).toEqual([]);
  });

  it("shows the effective percentage and converts typed percentages", () => {
    const [l] = computeSaleTotals({ lines: [line("200", "10"), line("200")], discountAmount: "39", pricesIncludeTax: true }).lines;
    expect(s(effectiveDiscountPercent(l))).toBe("14.5"); // 10 + 19 of 200
    expect(s(percentOf("1234.56", "12.5"))).toBe("154.32");
  });
});

describe("payment state", () => {
  it("derives what is due and the status like purchases", () => {
    expect(s(saleDue({ grandTotal: "100", paidAmount: "100", returnedAmount: "30", refundedAmount: "30" }))).toBe("0");
    expect(salePaymentStatus({ grandTotal: "100", paidAmount: "100", returnedAmount: "0", refundedAmount: "0" })).toBe("PAID");
    expect(salePaymentStatus({ grandTotal: "100", paidAmount: "40", returnedAmount: "0", refundedAmount: "0" })).toBe("PARTIALLY_PAID");
    expect(salePaymentStatus({ grandTotal: "100", paidAmount: "0", returnedAmount: "0", refundedAmount: "0" })).toBe("UNPAID");
    expect(salePaymentStatus({ grandTotal: "0", paidAmount: "0", returnedAmount: "0", refundedAmount: "0" })).toBe("PAID");
  });
});

describe("return value", () => {
  const line = { quantity: "3", lineTotal: "290", taxAmount: "44.24", unitCost: "100.3333", lineCost: "301" };
  const none = { quantity: "0", value: "0", tax: "0", cost: "0" };

  it("values part of a line at what the customer paid per unit", () => {
    const one = returnLineValue(line, none, "1");
    expect([one.value, one.tax, one.cost].map(s)).toEqual(["96.67", "14.75", "100.33"]);
  });

  it("gives back exactly what is left when the rest of a line comes back", () => {
    const one = returnLineValue(line, none, "1");
    const rest = returnLineValue(line, { quantity: "1", value: one.value, tax: one.tax, cost: one.cost }, "2");
    expect(s(one.value.plus(rest.value))).toBe("290");
    expect(s(one.tax.plus(rest.tax))).toBe("44.24");
    expect(s(one.cost.plus(rest.cost))).toBe("301");
  });

  it("never gives back more than is left of a line", () => {
    // Rounding up on earlier parts: the last part is what is left, not the rounded share.
    const tiny = { quantity: "3", lineTotal: "0.10", taxAmount: "0", unitCost: "0", lineCost: "0" };
    const a = returnLineValue(tiny, none, "1"); // 0.03
    const b = returnLineValue(tiny, { quantity: "1", value: a.value, tax: "0", cost: "0" }, "1"); // 0.03
    const c = returnLineValue(tiny, { quantity: "2", value: a.value.plus(b.value), tax: "0", cost: "0" }, "1");
    expect([a.value, b.value, c.value].map(s)).toEqual(["0.03", "0.03", "0.04"]);
  });
});

describe("sale request validation", () => {
  const base = { lines: [{ productId: P, quantity: "1" }], idempotencyKey: KEY };

  it("has no price field and normalises blanks", () => {
    const parsed = saleCreateSchema.parse({ ...base, lines: [{ productId: P, quantity: "1", unitPrice: "1" }] });
    expect(parsed.lines[0]).toEqual({ productId: P, quantity: "1", discount: null });
    expect(parsed).toMatchObject({ customerId: null, payments: [], expectedTotal: null, discountAmount: null });
  });

  it("rejects repeated products, zero quantities, short cash and walk-in details on a customer sale", () => {
    expect(saleCreateSchema.safeParse({ ...base, lines: [{ productId: P, quantity: "1" }, { productId: P, quantity: "2" }] }).success).toBe(false);
    expect(saleCreateSchema.safeParse({ ...base, lines: [{ productId: P, quantity: "0" }] }).success).toBe(false);
    expect(saleCreateSchema.safeParse({ ...base, payments: [{ paymentMethodId: Q, amount: "100", tendered: "50" }] }).success).toBe(false);
    expect(saleCreateSchema.safeParse({ ...base, customerId: Q, walkInName: "Kamal" }).success).toBe(false);
    expect(saleCreateSchema.safeParse({ ...base, lines: [] }).success).toBe(false);
  });

  it("validates returns and tax rates", () => {
    const ret = { saleId: P, reason: "Wrong part", idempotencyKey: KEY, lines: [{ saleItemId: Q, quantity: "1", condition: "SELLABLE" }] };
    expect(salesReturnSchema.parse(ret).refund).toBeNull();
    expect(salesReturnSchema.safeParse({ ...ret, lines: [...ret.lines, ...ret.lines] }).success).toBe(false);
    expect(salesReturnSchema.safeParse({ ...ret, reason: " " }).success).toBe(false);

    expect(taxRateInputSchema.parse({ name: "VAT", rate: "18" })).toMatchObject({ rate: "18", isDefault: false, isActive: true });
    expect(taxRateInputSchema.safeParse({ name: "VAT", rate: "100.01" }).success).toBe(false);
    expect(taxRateInputSchema.safeParse({ name: "VAT", rate: "-1" }).success).toBe(false);
    expect(taxRateInputSchema.safeParse({ name: "VAT", rate: "18", isDefault: true, isActive: false }).success).toBe(false);
  });
});

describe("till product grid query", () => {
  it("defaults to the first page of best sellers", () => {
    expect(posCatalogQuery.parse({})).toEqual({ inStock: false, sort: "popular", page: 1, pageSize: 24 });
  });

  it("reads the filters from a query string", () => {
    const id = "6f1c2c7e-3a1b-4c55-9a1e-2f6a8b0c1d2e";
    expect(posCatalogQuery.parse({ q: "  axio pad ", categoryId: id, modelId: id, year: "2015", inStock: "true", sort: "price_desc", page: "3", pageSize: "48" })).toEqual({
      q: "axio pad",
      categoryId: id,
      modelId: id,
      year: 2015,
      inStock: true,
      sort: "price_desc",
      page: 3,
      pageSize: 48,
    });
  });

  it("ignores bad values instead of failing the till", () => {
    expect(
      posCatalogQuery.parse({ categoryId: "nope", brandId: "1", year: "15", inStock: "yes", sort: "random", page: "0", pageSize: "5000", q: "x".repeat(101) }),
    ).toEqual({ inStock: false, sort: "popular", page: 1, pageSize: 24 });
  });
});
