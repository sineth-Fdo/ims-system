import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError, ForbiddenError } from "@/lib/errors";
import { addDays, localDateString, toDateOnly } from "@/lib/dates";
import { productInputSchema, type ProductFormValues } from "@/lib/validations/catalog";
import { customerInputSchema } from "@/lib/validations/parties";
import { adjustmentInputSchema } from "@/lib/validations/inventory";
import { reasonSchema } from "@/lib/validations/common";
import { saleCreateSchema, salesReturnSchema, type SaleCreateFormValues } from "@/lib/validations/sales";
import { customerOpeningBalanceSchema, customerPaymentSchema } from "@/lib/validations/credit";
import { createProduct } from "@/services/product.service";
import { createCustomer } from "@/services/customer.service";
import { postAdjustment } from "@/services/stock-adjustment.service";
import { getSetting, updateSetting } from "@/services/settings.service";
import { createSale, getSale, listSales, voidSale } from "@/services/sale.service";
import { createSalesReturn } from "@/services/sales-return.service";
import {
  createCustomerOpeningBalance,
  getCustomerOpenInvoices,
  recordCustomerPayment,
  voidCustomerOpeningBalance,
  voidCustomerPayment,
} from "@/services/customer-payment.service";
import { getCustomerAccount, getCustomerStatement, getReceivablesSummary, listReceivables } from "@/services/customer-account.service";
import { customerBalance, findCustomerBalanceMismatches } from "@/repositories/customer-ledger.repository";
import { findLedgerMismatches } from "@/repositories/inventory.repository";
import { newContext, uniq } from "./helpers";

type Ctx = Awaited<ReturnType<typeof newContext>>;

let owner: Ctx;
let manager: Ctx;
let cashier: Ctx;
let cash = "";
let cheque = "";
let today = "";
let product = { id: "" };

const SALES_RULES = { maxDiscountPercent: 10, defaultCreditDays: 30, returnWindowDays: 0, blockCreditWhenOverdue: true };

const errorOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected an error");
};
const codeOf = async (p: Promise<unknown>) => ((await errorOf(p)) as AppError).code;

/** Runs `fn` as if it were `days` days from now (only Date is faked: the database clock is real). */
async function daysLater<T>(days: number, fn: () => Promise<T>) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(Date.now() + days * 86_400_000));
  try {
    return await fn();
  } finally {
    vi.useRealTimers();
  }
}

async function stocked(overrides: Partial<ProductFormValues> = {}) {
  const p = await createProduct(owner, productInputSchema.parse({ name: `Oil filter ${uniq()}`, unit: "pcs", sellingPrice: "1000", reorderLevel: "1", ...overrides }));
  await postAdjustment(owner, adjustmentInputSchema.parse({ type: "OPENING", reason: "Opening", idempotencyKey: randomUUID(), lines: [{ productId: p.id, quantity: "1000", unitCost: "600" }] }));
  return p;
}

const customer = (creditLimit: string | null = "10000", creditDays: number | null = null) =>
  createCustomer(owner, customerInputSchema.parse({ name: `Garage ${uniq()}`, creditLimit, creditDays }));

/** Sell `qty` × 1,000 to a customer, paying `paid` in cash now and putting the rest on account. */
const sellOnAccount = (ctx: Ctx, customerId: string, qty: string, paid = "0", extra: Partial<SaleCreateFormValues> = {}) =>
  createSale(
    ctx,
    saleCreateSchema.parse({
      customerId,
      lines: [{ productId: product.id, quantity: qty }],
      payments: Number(paid) > 0 ? [{ paymentMethodId: cash, amount: paid }] : [],
      onAccount: true,
      idempotencyKey: randomUUID(),
      ...extra,
    }),
  );

const pay = (ctx: Ctx, customerId: string, amount: string, extra: Record<string, unknown> = {}) =>
  recordCustomerPayment(
    ctx,
    customerPaymentSchema.parse({ customerId, amount, paymentMethodId: cash, receivedOn: today, idempotencyKey: randomUUID(), ...extra }),
  );

const saleMoney = async (id: string) => {
  const s = await prisma.sale.findUniqueOrThrow({ where: { id } });
  return { paid: s.paidAmount.toString(), status: s.paymentStatus, due: s.grandTotal.minus(s.returnedAmount).minus(s.paidAmount).plus(s.refundedAmount).toString() };
};

const balance = async (customerId: string) => (await customerBalance(prisma, customerId)).toString();

const ledgerTypes = async (customerId: string) =>
  (await prisma.customerLedgerEntry.findMany({ where: { customerId }, orderBy: { id: "asc" } })).map((e) => `${e.type} ${e.amount.toString()}`);

beforeAll(async () => {
  owner = await newContext("owner");
  manager = await newContext("manager");
  cashier = await newContext("cashier");
  cash = (await prisma.paymentMethod.findUniqueOrThrow({ where: { code: "CASH" } })).id;
  cheque = (await prisma.paymentMethod.findFirstOrThrow({ where: { kind: { not: "CASH" }, isActive: true } })).id;
  await updateSetting(owner, "sales", SALES_RULES);
  await updateSetting(owner, "tax", { enabled: false, pricesIncludeTax: true, registrationNumber: null });
  today = localDateString(new Date(), (await getSetting("localization")).timezone);
  product = await stocked();
});

afterAll(async () => {
  await updateSetting(owner, "sales", SALES_RULES);
});

describe("selling on account", () => {
  it("puts the unpaid part on the customer's account with a due date and posts both to the ledger", async () => {
    const c = await customer("10000", 14);
    const saved = await sellOnAccount(cashier, c.id, "3", "500");
    expect(saved).toMatchObject({ grandTotal: "3000.00", onAccount: "2500.00", dueDate: addDays(today, 14) });

    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saved.id } });
    expect([sale.paidAmount.toString(), sale.paymentStatus, toDateOnly(sale.dueDate!)]).toEqual(["500", "PARTIALLY_PAID", addDays(today, 14)]);
    expect(await ledgerTypes(c.id)).toEqual(["SALE 3000", "SALE_PAYMENT -500"]);
    expect(await balance(c.id)).toBe("2500");

    const account = await getCustomerAccount(cashier.user, c.id);
    expect(account).toMatchObject({ balance: "2500.00", creditLimit: "10000.00", available: "7500.00", overdueAmount: "0.00", openInvoices: 1, onHold: false });

    // A paid-in-full sale to a registered customer shows on the statement too, and nets to zero.
    const paidSale = await createSale(
      cashier,
      saleCreateSchema.parse({ customerId: c.id, lines: [{ productId: product.id, quantity: "1" }], payments: [{ paymentMethodId: cash, amount: "1000" }], idempotencyKey: randomUUID() }),
    );
    expect(paidSale).toMatchObject({ onAccount: "0.00", dueDate: null });
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: paidSale.id } })).dueDate).toBeNull();
    expect(await balance(c.id)).toBe("2500");
    expect(await findCustomerBalanceMismatches(prisma, [c.id])).toEqual([]);
  });

  it("never turns a short payment into credit unless asked, and never for a walk-in", async () => {
    const c = await customer();
    const short = saleCreateSchema.parse({
      customerId: c.id,
      lines: [{ productId: product.id, quantity: "1" }],
      payments: [{ paymentMethodId: cash, amount: "400" }],
      idempotencyKey: randomUUID(),
    });
    expect(await codeOf(createSale(cashier, short))).toBe("PAYMENT_SHORT");
    expect(() => saleCreateSchema.parse({ lines: [{ productId: product.id, quantity: "1" }], onAccount: true, idempotencyKey: randomUUID() })).toThrow();
    // Paying more than the bill is still refused on account.
    expect(await codeOf(sellOnAccount(cashier, c.id, "1", "1500"))).toBe("PAYMENT_TOO_MUCH");
    expect(await balance(c.id)).toBe("0");
  });

  it("refuses credit to a customer without a credit limit, even for the owner", async () => {
    const c = await customer(null);
    expect(await codeOf(sellOnAccount(owner, c.id, "1", "0", { creditOverrideReason: "Known customer" }))).toBe("NO_CREDIT_ACCOUNT");
    expect(await prisma.sale.count({ where: { customerId: c.id } })).toBe(0);
  });

  it("enforces the credit limit; a manager may go over it with a reason, which is audited", async () => {
    const c = await customer("5000");
    await sellOnAccount(cashier, c.id, "4");
    // 4,000 owed + 2,000 = 6,000 > 5,000.
    const err = (await errorOf(sellOnAccount(cashier, c.id, "2"))) as AppError;
    expect(err.code).toBe("CREDIT_LIMIT_EXCEEDED");
    expect(err.details).toMatchObject({ balance: "4000.00", creditLimit: "5000.00", onAccount: "2000.00" });
    // Exactly up to the limit is fine.
    await sellOnAccount(cashier, c.id, "1");
    expect(await balance(c.id)).toBe("5000");

    expect(await codeOf(sellOnAccount(manager, c.id, "1"))).toBe("CREDIT_OVERRIDE_REASON_REQUIRED");
    const over = await sellOnAccount(manager, c.id, "1", "0", { creditOverrideReason: "Fleet order, owner approved" });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "sale.completed", entityId: over.id } });
    expect(audit.changes).toMatchObject({ onAccount: "1000.00", creditOverride: { problems: ["CREDIT_LIMIT_EXCEEDED"], reason: "Fleet order, owner approved", balance: "5000.00", limit: "5000.00" } });
    expect(await balance(c.id)).toBe("6000");
    expect((await getCustomerAccount(owner.user, c.id)).available).toBe("0.00");
  });

  it("holds credit while invoices are overdue (setting), unless a manager allows it", async () => {
    const c = await customer("50000", 10);
    await sellOnAccount(cashier, c.id, "1");
    await daysLater(11, async () => {
      const account = await getCustomerAccount(cashier.user, c.id);
      expect(account).toMatchObject({ overdueAmount: "1000.00", overdueInvoices: 1, onHold: true });
      expect(await codeOf(sellOnAccount(cashier, c.id, "1"))).toBe("CUSTOMER_OVERDUE");
      // Paying at the till is always fine.
      await createSale(
        cashier,
        saleCreateSchema.parse({ customerId: c.id, lines: [{ productId: product.id, quantity: "1" }], payments: [{ paymentMethodId: cash, amount: "1000" }], idempotencyKey: randomUUID() }),
      );
      await sellOnAccount(manager, c.id, "1", "0", { creditOverrideReason: "Paying Friday" });

      await updateSetting(owner, "sales", { ...SALES_RULES, blockCreditWhenOverdue: false });
      try {
        await sellOnAccount(cashier, c.id, "1");
      } finally {
        await updateSetting(owner, "sales", SALES_RULES);
      }
      expect((await listSales(cashier.user, { page: 1, pageSize: 20, customerId: c.id, payment: "OVERDUE" })).rows).toHaveLength(1);
    });
  });

  it("lets only one of two parallel credit sales use the last of the limit", async () => {
    const c = await customer("1500");
    const results = await Promise.allSettled([sellOnAccount(cashier, c.id, "1"), sellOnAccount(cashier, c.id, "1")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((failed.reason as AppError).code).toBe("CREDIT_LIMIT_EXCEEDED");
    expect(await balance(c.id)).toBe("1000");
  });
});

describe("customer payments", () => {
  it("pays the oldest invoices first (the opening balance, then sales by date)", async () => {
    const c = await customer("50000");
    await createCustomerOpeningBalance(manager, c.id, customerOpeningBalanceSchema.parse({ amount: "700", asOfDate: today }));
    const first = await sellOnAccount(cashier, c.id, "1");
    const second = await sellOnAccount(cashier, c.id, "2");
    expect(await balance(c.id)).toBe("3700");

    const saved = await pay(cashier, c.id, "1200");
    expect(saved.receiptNumber).toMatch(/^RCP-/);
    const payment = await prisma.customerPayment.findUniqueOrThrow({ where: { id: saved.id }, include: { allocations: { orderBy: { amount: "desc" } } } });
    expect(payment.allocations.map((a) => [a.openingBalanceId ? "opening" : a.saleId, a.amount.toString()])).toEqual([
      ["opening", "700"],
      [first.id, "500"],
    ]);
    expect(await saleMoney(first.id)).toEqual({ paid: "500", status: "PARTIALLY_PAID", due: "500" });
    expect(await saleMoney(second.id)).toEqual({ paid: "0", status: "UNPAID", due: "2000" });
    expect(await balance(c.id)).toBe("2500");
    expect((await prisma.customerOpeningBalance.findFirstOrThrow({ where: { customerId: c.id } })).paidAmount.toString()).toBe("700");

    // Partial then full: the rest clears everything.
    await pay(cashier, c.id, "2500");
    expect(await saleMoney(first.id)).toMatchObject({ status: "PAID", due: "0" });
    expect(await saleMoney(second.id)).toMatchObject({ status: "PAID", due: "0" });
    expect(await balance(c.id)).toBe("0");
    expect(await codeOf(pay(cashier, c.id, "1"))).toBe("NOTHING_OWED");
    expect(await findCustomerBalanceMismatches(prisma, [c.id])).toEqual([]);
  });

  it("takes a split chosen by hand and refuses overpayment, mismatches and other customers' invoices", async () => {
    const c = await customer("50000");
    const other = await customer("50000");
    const a = await sellOnAccount(cashier, c.id, "1");
    const b = await sellOnAccount(cashier, c.id, "2");
    const theirs = await sellOnAccount(cashier, other.id, "1");

    expect(await codeOf(pay(cashier, c.id, "3001"))).toBe("OVERPAYMENT");
    expect(await codeOf(pay(cashier, c.id, "500", { allocations: [{ saleId: a.id, amount: "1001" }] }))).toBe("OVERPAYMENT");
    expect(await codeOf(pay(cashier, c.id, "500", { allocations: [{ saleId: a.id, amount: "400" }] }))).toBe("ALLOCATION_MISMATCH");
    expect(await codeOf(pay(cashier, c.id, "500", { allocations: [{ saleId: theirs.id, amount: "500" }] }))).toBe("ALLOCATION_INVALID");

    await pay(cashier, c.id, "1500", { allocations: [{ saleId: b.id, amount: "1500" }], paymentMethodId: cheque, reference: "CHQ 001122" });
    expect(await saleMoney(a.id)).toMatchObject({ status: "UNPAID", due: "1000" });
    expect(await saleMoney(b.id)).toMatchObject({ status: "PARTIALLY_PAID", due: "500" });
    expect((await getCustomerOpenInvoices(cashier.user, c.id)).invoices.map((i) => [i.number, i.amountDue])).toEqual([
      [(await getSale(owner.user, a.id)).invoiceNumber, "1000.00"],
      [(await getSale(owner.user, b.id)).invoiceNumber, "500.00"],
    ]);
    expect(await findCustomerBalanceMismatches(prisma, [c.id, other.id])).toEqual([]);
  });

  it("returns the first payment for a repeated submit and takes two parallel payments one at a time", async () => {
    const c = await customer("50000");
    await sellOnAccount(cashier, c.id, "1");
    const input = customerPaymentSchema.parse({ customerId: c.id, amount: "1000", paymentMethodId: cash, receivedOn: today, idempotencyKey: randomUUID() });
    const [x, y] = await Promise.all([recordCustomerPayment(cashier, input), recordCustomerPayment(cashier, input)]);
    expect(x.id).toBe(y.id);
    expect([x.replayed, y.replayed].sort()).toEqual([false, true]);

    await sellOnAccount(cashier, c.id, "1");
    const results = await Promise.allSettled([pay(cashier, c.id, "1000"), pay(cashier, c.id, "1000")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason as AppError).code).toBe("NOTHING_OWED");
    expect(await balance(c.id)).toBe("0");
  });

  it("refuses a payment dated in the future", async () => {
    const c = await customer();
    await sellOnAccount(cashier, c.id, "1");
    expect(await codeOf(pay(cashier, c.id, "100", { receivedOn: addDays(today, 1) }))).toBe("DATE_IN_FUTURE");
  });

  it("voids a payment by reversal: the invoices are owed again; cashiers can't void", async () => {
    const c = await customer("50000");
    const sale = await sellOnAccount(cashier, c.id, "2");
    const saved = await pay(cashier, c.id, "1500");
    expect(await errorOf(voidCustomerPayment(cashier, saved.id, reasonSchema.parse({ reason: "Bounced" })))).toBeInstanceOf(ForbiddenError);

    await voidCustomerPayment(manager, saved.id, reasonSchema.parse({ reason: "Cheque bounced" }));
    const again = await voidCustomerPayment(manager, saved.id, reasonSchema.parse({ reason: "Twice" }));
    expect(again.replayed).toBe(true);
    expect(await saleMoney(sale.id)).toEqual({ paid: "0", status: "UNPAID", due: "2000" });
    expect(await ledgerTypes(c.id)).toEqual(["SALE 2000", "PAYMENT -1500", "PAYMENT_VOID 1500"]);
    const payment = await prisma.customerPayment.findUniqueOrThrow({ where: { id: saved.id } });
    expect([payment.status, payment.voidReason]).toEqual(["VOIDED", "Cheque bounced"]);
    expect(await findCustomerBalanceMismatches(prisma, [c.id])).toEqual([]);
  });
});

describe("voids and returns on credit sales", () => {
  it("won't void a credit sale with a payment against it; after the payment is voided, the void reverses the account", async () => {
    const c = await customer("50000");
    const sale = await sellOnAccount(cashier, c.id, "2", "300");
    const p = await pay(cashier, c.id, "700");
    expect(await codeOf(voidSale(manager, sale.id, reasonSchema.parse({ reason: "Wrong customer" })))).toBe("SALE_HAS_PAYMENTS");

    await voidCustomerPayment(manager, p.id, reasonSchema.parse({ reason: "Entered on the wrong account" }));
    await voidSale(manager, sale.id, reasonSchema.parse({ reason: "Wrong customer" }));
    expect(await ledgerTypes(c.id)).toEqual(["SALE 2000", "SALE_PAYMENT -300", "PAYMENT -700", "PAYMENT_VOID 700", "SALE_VOID -2000", "SALE_VOID_REFUND 300"]);
    expect(await balance(c.id)).toBe("0");
    expect(await findCustomerBalanceMismatches(prisma, [c.id])).toEqual([]);
    expect(await findLedgerMismatches(prisma, [product.id])).toEqual([]);
  });

  it("takes a return off what is owed first, and refunds only the rest", async () => {
    const c = await customer("50000");
    const sale = await sellOnAccount(cashier, c.id, "3", "1000"); // 3,000: 1,000 paid, 2,000 owed
    const detail = await getSale(owner.user, sale.id);
    const itemId = detail.items[0].id;

    // 1 back (1,000): all of it comes off the 2,000 owed, nothing to refund.
    const r1 = await createSalesReturn(
      cashier,
      salesReturnSchema.parse({ saleId: sale.id, reason: "Not needed", idempotencyKey: randomUUID(), lines: [{ saleItemId: itemId, quantity: "1", condition: "SELLABLE" }] }),
    );
    expect(r1.refundAmount).toBe("0.00");
    expect(await saleMoney(sale.id)).toEqual({ paid: "1000", status: "PARTIALLY_PAID", due: "1000" });
    expect(await balance(c.id)).toBe("1000");

    // 2 back (2,000): 1,000 clears what is owed, 1,000 is refunded (they had paid it).
    expect(
      await codeOf(
        createSalesReturn(
          cashier,
          salesReturnSchema.parse({ saleId: sale.id, reason: "Not needed", idempotencyKey: randomUUID(), lines: [{ saleItemId: itemId, quantity: "2", condition: "SELLABLE" }] }),
        ),
      ),
    ).toBe("REFUND_DETAILS_REQUIRED");
    const r2 = await createSalesReturn(
      cashier,
      salesReturnSchema.parse({
        saleId: sale.id,
        reason: "Not needed",
        idempotencyKey: randomUUID(),
        lines: [{ saleItemId: itemId, quantity: "2", condition: "SELLABLE" }],
        refund: { paymentMethodId: cash },
      }),
    );
    expect(r2.refundAmount).toBe("1000.00");
    const ret = await prisma.salesReturn.findUniqueOrThrow({ where: { id: r2.id } });
    expect([ret.creditAmount.toString(), ret.refundAmount.toString()]).toEqual(["1000", "1000"]);
    expect(await saleMoney(sale.id)).toMatchObject({ status: "PAID", due: "0" });
    expect(await ledgerTypes(c.id)).toEqual(["SALE 3000", "SALE_PAYMENT -1000", "RETURN -1000", "RETURN -2000", "REFUND 1000"]);
    expect(await balance(c.id)).toBe("0");
    expect(await findCustomerBalanceMismatches(prisma, [c.id])).toEqual([]);
  });

  it("charges the customer again when a payment that was partly refunded bounces", async () => {
    const c = await customer("50000");
    const sale = await sellOnAccount(cashier, c.id, "2"); // 2,000 on account
    const itemId = (await getSale(owner.user, sale.id)).items[0].id;
    const p = await pay(cashier, c.id, "2000", { paymentMethodId: cheque, reference: "CHQ 77" });
    // One item returned and refunded in cash while the cheque looked good.
    await createSalesReturn(
      cashier,
      salesReturnSchema.parse({
        saleId: sale.id,
        reason: "Wrong size",
        idempotencyKey: randomUUID(),
        lines: [{ saleItemId: itemId, quantity: "1", condition: "SELLABLE" }],
        refund: { paymentMethodId: cash },
      }),
    );
    expect(await balance(c.id)).toBe("0");
    await voidCustomerPayment(manager, p.id, reasonSchema.parse({ reason: "Cheque bounced" }));
    // They kept one item (1,000) and got 1,000 in cash, but never really paid.
    expect(await balance(c.id)).toBe("2000");
    expect(await saleMoney(sale.id)).toMatchObject({ paid: "0", status: "UNPAID", due: "2000" });
    expect(await findCustomerBalanceMismatches(prisma, [c.id])).toEqual([]);
  });
});

describe("opening balances", () => {
  it("needs credit.adjust, is due after the credit days, is entered once and voided only while unpaid", async () => {
    const c = await customer("50000", 20);
    const input = customerOpeningBalanceSchema.parse({ amount: "4500", asOfDate: addDays(today, -5) });
    expect(await errorOf(createCustomerOpeningBalance(cashier, c.id, input))).toBeInstanceOf(ForbiddenError);
    const ob = await createCustomerOpeningBalance(manager, c.id, input);
    const row = await prisma.customerOpeningBalance.findUniqueOrThrow({ where: { id: ob.id } });
    expect(toDateOnly(row.dueDate)).toBe(addDays(today, 15));
    expect(await codeOf(createCustomerOpeningBalance(manager, c.id, input))).toBe("OPENING_BALANCE_EXISTS");
    expect(await balance(c.id)).toBe("4500");

    const p = await pay(cashier, c.id, "500");
    expect(await codeOf(voidCustomerOpeningBalance(manager, ob.id, reasonSchema.parse({ reason: "Wrong amount" })))).toBe("OPENING_BALANCE_PAID");
    await voidCustomerPayment(manager, p.id, reasonSchema.parse({ reason: "Wrong account" }));
    await voidCustomerOpeningBalance(manager, ob.id, reasonSchema.parse({ reason: "Wrong amount" }));
    expect(await balance(c.id)).toBe("0");
    // Re-entered with an explicit due date.
    await createCustomerOpeningBalance(manager, c.id, customerOpeningBalanceSchema.parse({ amount: "4000", asOfDate: today, dueDate: addDays(today, 3) }));
    expect(await balance(c.id)).toBe("4000");
    expect(await findCustomerBalanceMismatches(prisma, [c.id])).toEqual([]);
  });
});

describe("statement and receivables", () => {
  it("shows a running balance for a date range with the balance brought forward", async () => {
    const c = await customer("50000");
    await createCustomerOpeningBalance(manager, c.id, customerOpeningBalanceSchema.parse({ amount: "800", asOfDate: today }));
    await sellOnAccount(cashier, c.id, "2", "500");
    await pay(cashier, c.id, "300");

    const all = await getCustomerStatement(cashier.user, c.id, { from: today, to: today });
    expect(all.openingBalance).toBe("0.00");
    expect(all.entries.map((e) => [e.type, e.amount, e.balanceAfter])).toEqual([
      ["OPENING_BALANCE", "800.00", "800.00"],
      ["SALE", "2000.00", "2800.00"],
      ["SALE_PAYMENT", "-500.00", "2300.00"],
      ["PAYMENT", "-300.00", "2000.00"],
    ]);
    expect([all.charged, all.credited, all.closingBalance]).toEqual(["2800.00", "800.00", "2000.00"]);
    expect(all.entries[1].invoiceNumber).toMatch(/^INV-/);
    expect(all.entries[3].receiptNumber).toMatch(/^RCP-/);

    // A later range starts from everything before it.
    const later = await getCustomerStatement(cashier.user, c.id, { from: addDays(today, 1), to: addDays(today, 7) });
    expect([later.openingBalance, later.entries.length, later.closingBalance]).toEqual(["2000.00", 0, "2000.00"]);
    // An earlier one has nothing.
    const earlier = await getCustomerStatement(cashier.user, c.id, { from: addDays(today, -7), to: addDays(today, -1) });
    expect([earlier.openingBalance, earlier.entries.length, earlier.closingBalance]).toEqual(["0.00", 0, "0.00"]);
  });

  it("ages what customers owe by days past due", async () => {
    const c = await customer("50000", 10);
    await sellOnAccount(cashier, c.id, "1"); // due in 10 days
    await createCustomerOpeningBalance(manager, c.id, customerOpeningBalanceSchema.parse({ amount: "250", asOfDate: today, dueDate: addDays(today, 60) }));

    const now = await listReceivables(cashier.user, { page: 1, pageSize: 20, q: c.code, overdue: false });
    expect(now.rows).toHaveLength(1);
    expect(now.rows[0]).toMatchObject({ amountDue: "1250.00", overdueAmount: "0.00", current: "1250.00", openInvoices: 2 });
    expect((await listReceivables(cashier.user, { page: 1, pageSize: 20, q: c.code, overdue: true })).rows).toHaveLength(0);

    await daysLater(45, async () => {
      // The sale is 35 days late; the opening balance is not due yet.
      const later = await listReceivables(cashier.user, { page: 1, pageSize: 20, q: c.code, overdue: true });
      expect(later.rows[0]).toMatchObject({ amountDue: "1250.00", overdueAmount: "1000.00", current: "250.00", d31_60: "1000.00", d1_30: "0.00" });
      const summary = await getReceivablesSummary(cashier.user);
      expect(Number(summary.buckets.d31_60)).toBeGreaterThanOrEqual(1000);
      expect(summary.overdueCustomers).toBeGreaterThanOrEqual(1);
    });
  });
});

describe("database guards", () => {
  it("keeps the customer account append-only and payments void-only", async () => {
    const c = await customer("50000");
    await sellOnAccount(cashier, c.id, "1");
    const saved = await pay(cashier, c.id, "100");
    const entry = await prisma.customerLedgerEntry.findFirstOrThrow({ where: { customerId: c.id } });
    await expect(prisma.customerLedgerEntry.update({ where: { id: entry.id }, data: { amount: "1" } })).rejects.toThrow(/append-only/);
    await expect(prisma.customerLedgerEntry.delete({ where: { id: entry.id } })).rejects.toThrow(/append-only/);
    await expect(prisma.customerPayment.update({ where: { id: saved.id }, data: { amount: "50" } })).rejects.toThrow(/only be voided/);
    await expect(prisma.customerPayment.delete({ where: { id: saved.id } })).rejects.toThrow(/never deleted/);
    const allocation = await prisma.customerPaymentAllocation.findFirstOrThrow({ where: { paymentId: saved.id } });
    await expect(prisma.customerPaymentAllocation.update({ where: { id: allocation.id }, data: { amount: "1" } })).rejects.toThrow(/append-only/);
    // A ledger row with the wrong sign is refused.
    await expect(
      prisma.customerLedgerEntry.create({ data: { customerId: c.id, type: "PAYMENT", amount: "100", customerPaymentId: saved.id, description: "x", createdById: owner.user.id } }),
    ).rejects.toThrow(/customer_ledger_entry_sign/);
    // A credit sale's due date can't be changed afterwards.
    const sale = await prisma.sale.findFirstOrThrow({ where: { customerId: c.id } });
    await expect(prisma.sale.update({ where: { id: sale.id }, data: { dueDate: new Date("2030-01-01") } })).rejects.toThrow(/can't be changed/);
  });

  it("all customer accounts agree with their documents", async () => {
    expect(await findCustomerBalanceMismatches(prisma)).toEqual([]);
  });
});
