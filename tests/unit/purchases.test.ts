import { describe, expect, it } from "vitest";
import { dec } from "@/lib/money";
import { addDays, isDateOnly, localDateString, parseDateOnly, toDateOnly } from "@/lib/dates";
import { allocateCents, computePurchaseTotals, purchasePaymentStatus, purchaseTotalsProblems } from "@/lib/purchases/totals";
import { purchaseCreateSchema, purchaseReturnSchema, supplierPaymentSchema } from "@/lib/validations/purchases";

const s = (values: { toString(): string }[]) => values.map(String);
const ID = "4b0c1c3e-2f7a-4c55-9d1e-0a6f1c2b3d4e";
const ID2 = "7d1e2f3a-4b5c-4d6e-8f70-819203a4b5c6";

describe("cent allocation", () => {
  it("splits by weight and always adds up to the total", () => {
    expect(s(allocateCents(dec(100), [dec(1), dec(1), dec(1)]))).toEqual(["33.34", "33.33", "33.33"]);
    expect(s(allocateCents(dec("0.01"), [dec(1), dec(1)]))).toEqual(["0.01", "0"]);
    expect(s(allocateCents(dec(10), [dec(3), dec(1)]))).toEqual(["7.5", "2.5"]);
    const parts = allocateCents(dec("1234.57"), [dec("0.33"), dec("17"), dec("5.5"), dec("100")]);
    expect(parts.reduce((a, b) => a.plus(b), dec(0)).toString()).toBe("1234.57");
  });

  it("gives everything to the first part when there is nothing to weigh by", () => {
    expect(s(allocateCents(dec(5), [dec(0), dec(0)]))).toEqual(["5", "0"]);
    expect(allocateCents(dec(5), [])).toEqual([]);
  });
});

describe("purchase totals and landed cost", () => {
  it("shares charges, tax and invoice discount by line value", () => {
    const t = computePurchaseTotals({
      lines: [
        { quantity: "10", unitCost: "100", discount: "50" },
        { quantity: "5", unitCost: "10" },
      ],
      charges: [{ amount: "60" }, { amount: "40" }],
      taxAmount: "20",
      discountAmount: "70",
    });
    expect(s([t.subtotal, t.chargesTotal, t.taxAmount, t.discountAmount, t.grandTotal])).toEqual(["1000", "100", "20", "70", "1050"]);
    expect(t.lines.map((l) => s([l.gross, l.lineTotal, l.landedTotal, l.landedUnitCost]))).toEqual([
      ["1000", "950", "997.5", "99.75"],
      ["50", "50", "52.5", "10.5"],
    ]);
  });

  it("rounds each line to cents and keeps landed unit cost to 4 places", () => {
    const t = computePurchaseTotals({ lines: [{ quantity: "3", unitCost: "0.3333" }], charges: [{ amount: "0.01" }] });
    expect(s([t.lines[0].gross, t.grandTotal, t.lines[0].landedTotal, t.lines[0].landedUnitCost])).toEqual(["1", "1.01", "1.01", "0.3367"]);
  });

  it("free lines share the extras by quantity", () => {
    const t = computePurchaseTotals({ lines: [{ quantity: "1", unitCost: "0" }, { quantity: "3", unitCost: "0" }], charges: [{ amount: "8" }] });
    expect(t.lines.map((l) => l.landedTotal.toString())).toEqual(["2", "6"]);
  });

  it("flags discounts larger than what they discount", () => {
    expect(purchaseTotalsProblems({ lines: [{ quantity: "1", unitCost: "10", discount: "10.01" }] })).toEqual([{ kind: "line_discount", index: 0 }]);
    // The invoice discount may use up the charges and tax too, but no more.
    expect(purchaseTotalsProblems({ lines: [{ quantity: "1", unitCost: "10" }], taxAmount: "5", discountAmount: "15" })).toEqual([]);
    expect(purchaseTotalsProblems({ lines: [{ quantity: "1", unitCost: "10" }], taxAmount: "5", discountAmount: "15.01" })).toEqual([{ kind: "invoice_discount" }]);
    expect(() => computePurchaseTotals({ lines: [{ quantity: "1", unitCost: "1", discount: "2" }] })).toThrow();
  });
});

describe("purchase payment status", () => {
  const p = (paid: string, returned = "0", refunded = "0") => purchasePaymentStatus({ grandTotal: "100", paidAmount: paid, returnedAmount: returned, refundedAmount: refunded });
  it("follows what is still owed", () => {
    expect(p("0")).toBe("UNPAID");
    expect(p("40")).toBe("PARTIALLY_PAID");
    expect(p("100")).toBe("PAID");
    expect(p("0", "100")).toBe("PAID"); // everything returned
    expect(p("80", "50", "30")).toBe("PAID"); // paid 80, returned 50, 30 refunded
    expect(p("30", "0", "30")).toBe("UNPAID"); // whatever was paid came back
  });
});

describe("date-only values", () => {
  it("are plain calendar dates, independent of the server timezone", () => {
    expect(isDateOnly("2026-02-29")).toBe(false);
    expect(isDateOnly("2028-02-29")).toBe(true);
    expect(isDateOnly("2026-12-8")).toBe(false);
    expect(parseDateOnly("2026-12-08").toISOString()).toBe("2026-12-08T00:00:00.000Z");
    expect(toDateOnly(parseDateOnly("2026-12-08"))).toBe("2026-12-08");
    expect(addDays("2026-12-20", 30)).toBe("2027-01-19");
    // 20:00 UTC on 8 Dec is already 9 Dec in Colombo.
    expect(localDateString(new Date("2026-12-08T20:00:00Z"), "Asia/Colombo")).toBe("2026-12-09");
  });
});

describe("purchase validation", () => {
  const base = { supplierId: ID, idempotencyKey: ID2, lines: [{ productId: ID, quantity: "2", unitCost: "10" }] };
  it("accepts a simple purchase and fills defaults", () => {
    const r = purchaseCreateSchema.parse(base);
    expect(r.charges).toEqual([]);
    expect(r.lines[0].quantity).toBe("2");
  });

  it("rejects empty purchases, zero quantities and bad dates", () => {
    expect(purchaseCreateSchema.safeParse({ ...base, lines: [] }).success).toBe(false);
    expect(purchaseCreateSchema.safeParse({ ...base, lines: [{ productId: ID, quantity: "0", unitCost: "1" }] }).success).toBe(false);
    expect(purchaseCreateSchema.safeParse({ ...base, dueDate: "2026-13-01" }).success).toBe(false);
  });

  it("a payment must name what it pays at most once", () => {
    const pay = { supplierId: ID, amount: "10", paymentMethodId: ID, paidOn: "2026-12-01", idempotencyKey: ID2 };
    expect(supplierPaymentSchema.safeParse(pay).success).toBe(true);
    expect(
      supplierPaymentSchema.safeParse({
        ...pay,
        allocations: [
          { purchaseId: ID, amount: "5" },
          { purchaseId: ID, amount: "5" },
        ],
      }).success,
    ).toBe(false);
  });

  it("a return needs at least one line with a positive quantity", () => {
    const ret = { purchaseId: ID, from: "MAIN", reason: "Wrong part", idempotencyKey: ID2 };
    expect(purchaseReturnSchema.safeParse({ ...ret, lines: [{ purchaseItemId: ID, quantity: "1" }] }).success).toBe(true);
    expect(purchaseReturnSchema.safeParse({ ...ret, lines: [] }).success).toBe(false);
    expect(purchaseReturnSchema.safeParse({ ...ret, lines: [{ purchaseItemId: ID, quantity: "0" }] }).success).toBe(false);
  });
});
