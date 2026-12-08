import { describe, expect, it } from "vitest";
import { dec } from "@/lib/money";
import { ageingBucket, availableCredit, creditDueDate, creditProblems, daysOverdue } from "@/lib/sales/credit";
import { customerOpeningBalanceSchema, customerPaymentSchema } from "@/lib/validations/credit";
import { saleCreateSchema } from "@/lib/validations/sales";

const P = "11111111-1111-4111-8111-111111111111";
const Q = "22222222-2222-4222-8222-222222222222";
const KEY = "33333333-3333-4333-8333-333333333333";
const codes = (p: ReturnType<typeof creditProblems>) => p.map((x) => x.code);

describe("credit rules", () => {
  it("allows credit up to exactly the limit", () => {
    expect(creditProblems({ creditLimit: "5000", balance: "4000", overdue: "0" }, "1000", { blockWhenOverdue: true })).toEqual([]);
    const over = creditProblems({ creditLimit: "5000", balance: "4000", overdue: "0" }, "1000.01", { blockWhenOverdue: true });
    expect(codes(over)).toEqual(["CREDIT_LIMIT_EXCEEDED"]);
    expect(over[0]).toMatchObject({ overridable: true });
    if (over[0].code === "CREDIT_LIMIT_EXCEEDED") expect(over[0].over.toString()).toBe("0.01");
  });

  it("gives no credit without a credit account, and that can't be overridden", () => {
    const p = creditProblems({ creditLimit: null, balance: "0", overdue: "0" }, "1", { blockWhenOverdue: false });
    expect(p).toEqual([{ code: "NO_CREDIT_ACCOUNT", overridable: false }]);
    // A limit of 0 is a credit account with nothing available.
    expect(codes(creditProblems({ creditLimit: "0", balance: "0", overdue: "0" }, "1", { blockWhenOverdue: false }))).toEqual(["CREDIT_LIMIT_EXCEEDED"]);
  });

  it("holds credit while something is overdue, only when the setting is on", () => {
    const standing = { creditLimit: "50000", balance: "1000", overdue: "1000" };
    expect(codes(creditProblems(standing, "100", { blockWhenOverdue: true }))).toEqual(["CUSTOMER_OVERDUE"]);
    expect(creditProblems(standing, "100", { blockWhenOverdue: false })).toEqual([]);
    // Nothing on account, nothing to check.
    expect(creditProblems({ ...standing, creditLimit: null }, "0", { blockWhenOverdue: true })).toEqual([]);
  });

  it("works out the credit still available", () => {
    expect(availableCredit({ creditLimit: "5000", balance: "1200.50" })?.toString()).toBe("3799.5");
    expect(availableCredit({ creditLimit: "5000", balance: "6000" })?.toString()).toBe("0");
    expect(availableCredit({ creditLimit: null, balance: dec(0) })).toBeNull();
  });

  it("dates a credit sale by the customer's days or the shop default", () => {
    expect(creditDueDate("2026-12-08", 14, 30)).toBe("2026-12-22");
    expect(creditDueDate("2026-12-08", null, 30)).toBe("2027-01-07");
    expect(creditDueDate("2026-12-08", 0, 30)).toBe("2026-12-08");
  });

  it("ages open amounts by days past due", () => {
    expect(daysOverdue("2026-12-01", "2026-12-08")).toBe(7);
    expect(daysOverdue("2027-03-01", "2027-02-27")).toBe(-2);
    expect(["2026-12-08", "2026-12-07", "2026-11-08", "2026-11-07", "2026-10-09", "2026-10-08", "2026-09-09", "2026-09-08"].map((d) => ageingBucket(d, "2026-12-08"))).toEqual([
      "current",
      "d1_30",
      "d1_30",
      "d31_60",
      "d31_60",
      "d61_90",
      "d61_90",
      "d90_plus",
    ]);
  });
});

describe("credit validation", () => {
  it("needs a registered customer to sell on account", () => {
    const base = { lines: [{ productId: P, quantity: "1" }], idempotencyKey: KEY };
    expect(saleCreateSchema.parse(base)).toMatchObject({ onAccount: false, creditOverrideReason: null });
    expect(saleCreateSchema.safeParse({ ...base, onAccount: true }).success).toBe(false);
    expect(saleCreateSchema.parse({ ...base, onAccount: true, customerId: Q }).onAccount).toBe(true);
  });

  it("validates payments and opening balances", () => {
    const pay = { customerId: P, amount: "1,250.50", paymentMethodId: Q, receivedOn: "2026-12-08", idempotencyKey: KEY };
    expect(customerPaymentSchema.parse(pay)).toMatchObject({ amount: "1250.50", allocations: [] });
    expect(customerPaymentSchema.safeParse({ ...pay, amount: "0" }).success).toBe(false);
    expect(customerPaymentSchema.safeParse({ ...pay, allocations: [{ saleId: Q, openingBalanceId: Q, amount: "1" }] }).success).toBe(false);
    expect(customerPaymentSchema.safeParse({ ...pay, allocations: [{ saleId: Q, amount: "1" }, { saleId: Q, amount: "2" }] }).success).toBe(false);

    expect(customerOpeningBalanceSchema.parse({ amount: "100", asOfDate: "2026-12-01" }).dueDate).toBeNull();
    expect(customerOpeningBalanceSchema.safeParse({ amount: "100", asOfDate: "2026-12-01", dueDate: "2026-11-30" }).success).toBe(false);
  });
});
