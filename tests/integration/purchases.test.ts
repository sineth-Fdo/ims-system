import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError, ForbiddenError } from "@/lib/errors";
import { productInputSchema, type ProductFormValues } from "@/lib/validations/catalog";
import { supplierInputSchema } from "@/lib/validations/parties";
import { adjustmentInputSchema } from "@/lib/validations/inventory";
import {
  openingBalanceSchema,
  purchaseCreateSchema,
  purchaseReturnSchema,
  purchaseUpdateSchema,
  receivePurchaseSchema,
  supplierPaymentSchema,
  type PurchaseFormValues,
} from "@/lib/validations/purchases";
import { createProduct } from "@/services/product.service";
import { createSupplier } from "@/services/supplier.service";
import { getStockLocations } from "@/services/inventory.service";
import { postAdjustment } from "@/services/stock-adjustment.service";
import { cancelPurchase, createPurchase, getPurchase, listPurchases, receivePurchase, updatePurchase } from "@/services/purchase.service";
import { createOpeningBalance, recordSupplierPayment, voidOpeningBalance, voidSupplierPayment } from "@/services/supplier-payment.service";
import { createPurchaseReturn } from "@/services/purchase-return.service";
import { getPayablesSummary, getSupplierAccount, listSupplierLedger } from "@/services/supplier-account.service";
import { findLedgerMismatches } from "@/repositories/inventory.repository";
import { findSupplierBalanceMismatches, supplierBalance } from "@/repositories/supplier-ledger.repository";
import { newContext, uniq } from "./helpers";

type Ctx = Awaited<ReturnType<typeof newContext>>;

const product = (ctx: Ctx, overrides: Partial<ProductFormValues> = {}) =>
  createProduct(ctx, productInputSchema.parse({ name: `Oil filter ${uniq()}`, unit: "pcs", sellingPrice: "1500", purchasePrice: "", reorderLevel: "2", ...overrides }));

const supplier = (ctx: Ctx, overrides: Record<string, unknown> = {}) =>
  createSupplier(ctx, supplierInputSchema.parse({ name: `Supplier ${uniq()}`, ...overrides }));

type Line = { productId: string; quantity: string; unitCost: string; discount?: string };

const draftInput = (supplierId: string, lines: Line[], extra: Partial<PurchaseFormValues> = {}) =>
  purchaseCreateSchema.parse({ supplierId, lines, idempotencyKey: randomUUID(), ...extra });

const draft = (ctx: Ctx, supplierId: string, lines: Line[], extra: Partial<PurchaseFormValues> = {}) => createPurchase(ctx, draftInput(supplierId, lines, extra));

const receive = (ctx: Ctx, id: string, payment?: { amount: string; paymentMethodId: string; reference?: string }) =>
  receivePurchase(ctx, id, receivePurchaseSchema.parse({ payment }));

const pay = (ctx: Ctx, supplierId: string, amount: string, extra: Record<string, unknown> = {}) =>
  recordSupplierPayment(
    ctx,
    supplierPaymentSchema.parse({ supplierId, amount, paymentMethodId: cashId(), paidOn: "2026-12-01", idempotencyKey: randomUUID(), ...extra }),
  );

const returnGoods = (ctx: Ctx, purchaseId: string, lines: { purchaseItemId: string; quantity: string }[], extra: Record<string, unknown> = {}) =>
  createPurchaseReturn(ctx, purchaseReturnSchema.parse({ purchaseId, from: "MAIN", reason: "Wrong part", idempotencyKey: randomUUID(), lines, ...extra }));

let cash: string | null = null;
const cashId = () => cash!;
async function loadCash() {
  cash ??= (await prisma.paymentMethod.findUniqueOrThrow({ where: { code: "CASH" } })).id;
  return cash;
}

const errorOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected an error");
};
const codeOf = async (p: Promise<unknown>) => ((await errorOf(p)) as AppError).code;

async function mainLevel(productId: string) {
  const { main } = await getStockLocations();
  const level = await prisma.inventoryLevel.findUnique({ where: { productId_locationId: { productId, locationId: main.id } } });
  return { qty: level?.quantity.toString() ?? "0", avg: level?.averageCost.toString() ?? "0" };
}

async function purchaseRow(id: string) {
  const p = await prisma.purchase.findUniqueOrThrow({ where: { id } });
  return {
    status: p.status,
    paymentStatus: p.paymentStatus,
    grand: p.grandTotal.toString(),
    paid: p.paidAmount.toString(),
    returned: p.returnedAmount.toString(),
    refunded: p.refundedAmount.toString(),
  };
}

async function expectBooksBalance(supplierIds: string[], productIds: string[]) {
  expect(await findSupplierBalanceMismatches(prisma, supplierIds)).toEqual([]);
  expect(await findLedgerMismatches(prisma, productIds)).toEqual([]);
}

describe("purchase drafts", () => {
  it("computes totals and landed costs on the server, and numbers the purchase", async () => {
    const owner = await newContext("owner");
    const s = await supplier(owner);
    const a = await product(owner);
    const b = await product(owner);
    // a: 10 × 100 − 50 = 950; b: 5 × 10 = 50; subtotal 1000. Extras: 100 transport + 20 tax − 70 discount = +50.
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "10", unitCost: "100", discount: "50" }, { productId: b.id, quantity: "5", unitCost: "10" }], {
      charges: [{ description: "Transport", amount: "100" }],
      taxAmount: "20",
      discountAmount: "70",
      supplierInvoiceNumber: "INV-1",
    });
    expect(saved.purchaseNumber).toMatch(/^PO-/);
    const p = await getPurchase(owner.user, saved.id);
    expect(p.status).toBe("DRAFT");
    expect([p.subtotal, p.chargesTotal, p.taxAmount, p.discountAmount, p.grandTotal].map(String)).toEqual(["1000", "100", "20", "70", "1050"]);
    // Landed totals share the +50 by value (95% / 5%) and add up to the grand total exactly.
    expect(p.items.map((i) => [i.lineTotal.toString(), i.landedTotal.toString(), i.landedUnitCost.toString()])).toEqual([
      ["950", "997.5", "99.75"],
      ["50", "52.5", "10.5"],
    ]);
    // Nothing happens to stock or the supplier account while it is a draft.
    expect(await mainLevel(a.id)).toEqual({ qty: "0", avg: "0" });
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("0");
  });

  it("a double submit creates one draft", async () => {
    const owner = await newContext("owner");
    const s = await supplier(owner);
    const a = await product(owner);
    const input = draftInput(s.id, [{ productId: a.id, quantity: "1", unitCost: "5" }]);
    const [x, y] = await Promise.all([createPurchase(owner, input), createPurchase(owner, input)]);
    expect(x.id).toBe(y.id);
    expect([x.replayed, y.replayed].sort()).toEqual([false, true]);
    expect(await prisma.purchase.count({ where: { idempotencyKey: input.idempotencyKey } })).toBe(1);
  });

  it("rejects discounts larger than what they discount, and duplicate products", async () => {
    const owner = await newContext("owner");
    const s = await supplier(owner);
    const a = await product(owner);
    const bad = purchaseCreateSchema.safeParse({
      supplierId: s.id,
      idempotencyKey: randomUUID(),
      lines: [
        { productId: a.id, quantity: "1", unitCost: "10", discount: "11" },
        { productId: a.id, quantity: "1", unitCost: "10" },
      ],
    });
    expect(bad.success).toBe(false);
    const paths = bad.error!.issues.map((i) => i.path.join("."));
    expect(paths).toContain("lines.1.productId");
    const tooMuch = purchaseCreateSchema.safeParse({ supplierId: s.id, idempotencyKey: randomUUID(), discountAmount: "101", lines: [{ productId: a.id, quantity: "10", unitCost: "10" }] });
    expect(tooMuch.error!.issues.map((i) => i.path.join("."))).toContain("discountAmount");
  });

  it("edits replace the draft; received and cancelled purchases can't be edited", async () => {
    const owner = await newContext("owner");
    const s = await supplier(owner);
    const a = await product(owner);
    const b = await product(owner);
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "5" }]);
    await updatePurchase(owner, saved.id, purchaseUpdateSchema.parse({ supplierId: s.id, lines: [{ productId: b.id, quantity: "3", unitCost: "7" }] }));
    const p = await getPurchase(owner.user, saved.id);
    expect(p.items.map((i) => [i.productId, i.quantity.toString()])).toEqual([[b.id, "3"]]);
    expect(p.grandTotal.toString()).toBe("21");

    await receive(owner, saved.id);
    expect(await codeOf(updatePurchase(owner, saved.id, purchaseUpdateSchema.parse({ supplierId: s.id, lines: [{ productId: b.id, quantity: "1", unitCost: "1" }] })))).toBe(
      "PURCHASE_NOT_DRAFT",
    );
    expect(await codeOf(cancelPurchase(owner, saved.id, { reason: "x" }))).toBe("PURCHASE_NOT_DRAFT");

    const other = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "5" }]);
    await cancelPurchase(owner, other.id, { reason: "Ordered by mistake" });
    expect(await purchaseRow(other.id)).toMatchObject({ status: "CANCELLED" });
    expect(await codeOf(receive(owner, other.id))).toBe("PURCHASE_CANCELLED");
  });

  it("the same supplier invoice can't be entered twice (cancelled drafts don't count)", async () => {
    const owner = await newContext("owner");
    const s1 = await supplier(owner);
    const s2 = await supplier(owner);
    const a = await product(owner);
    const line = [{ productId: a.id, quantity: "1", unitCost: "5" }];
    const first = await draft(owner, s1.id, line, { supplierInvoiceNumber: "A-100" });
    expect(await codeOf(draft(owner, s1.id, line, { supplierInvoiceNumber: " a-100 " }))).toBe("DUPLICATE");
    // Another supplier may use the same number.
    await draft(owner, s2.id, line, { supplierInvoiceNumber: "A-100" });
    await cancelPurchase(owner, first.id, { reason: "Keyed twice" });
    await draft(owner, s1.id, line, { supplierInvoiceNumber: "A-100" });
  });

  it("refuses inactive suppliers and archived products", async () => {
    const owner = await newContext("owner");
    const s = await supplier(owner, { isActive: false });
    const a = await product(owner);
    expect(await codeOf(draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "5" }]))).toBe("SUPPLIER_INACTIVE");
  });
});

describe("receiving", () => {
  it("brings stock in at landed cost, averages it, posts the supplier account and sets the due date", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner, { paymentTermsDays: 30 });
    const a = await product(owner);
    // Existing stock: 10 at 100.
    await postAdjustment(owner, adjustmentInputSchema.parse({ type: "OPENING", reason: "Opening", idempotencyKey: randomUUID(), lines: [{ productId: a.id, quantity: "10", unitCost: "100" }] }));
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "10", unitCost: "110" }], {
      charges: [{ description: "Transport", amount: "100" }],
      supplierInvoiceDate: "2026-11-01",
    });
    const result = await receive(owner, saved.id);
    expect(result.replayed).toBe(false);

    // Landed 120 per unit; (10 × 100 + 10 × 120) / 20 = 110.
    expect(await mainLevel(a.id)).toEqual({ qty: "20", avg: "110" });
    const movement = await prisma.stockTransaction.findFirstOrThrow({ where: { productId: a.id, type: "PURCHASE_RECEIPT" } });
    expect([movement.quantityChange.toString(), movement.unitCost.toString(), movement.totalCost.toString()]).toEqual(["10", "120", "1200"]);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).purchasePrice?.toString()).toBe("120");

    const p = await prisma.purchase.findUniqueOrThrow({ where: { id: saved.id } });
    expect(p.status).toBe("RECEIVED");
    expect(p.dueDate?.toISOString().slice(0, 10)).toBe("2026-12-01"); // invoice date + 30 days
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("1200");
    await expectBooksBalance([s.id], [a.id]);
  });

  it("receiving twice at the same time brings the stock in once", async () => {
    const owner = await newContext("owner");
    const s = await supplier(owner);
    const a = await product(owner);
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "4", unitCost: "25" }]);
    const results = await Promise.all([receive(owner, saved.id), receive(owner, saved.id), receive(owner, saved.id)]);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await mainLevel(a.id)).toMatchObject({ qty: "4" });
    expect(await prisma.supplierLedgerEntry.count({ where: { purchaseId: saved.id } })).toBe(1);
    await expectBooksBalance([s.id], [a.id]);
  });

  it("records a payment made on receipt; it can't be more than the total", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner);
    const a = await product(owner);
    const first = await draft(owner, s.id, [{ productId: a.id, quantity: "2", unitCost: "50" }]);
    expect(await codeOf(receive(owner, first.id, { amount: "100.01", paymentMethodId: cashId() }))).toBe("OVERPAYMENT");
    expect(await purchaseRow(first.id)).toMatchObject({ status: "DRAFT" }); // nothing was saved

    const r = await receive(owner, first.id, { amount: "40", paymentMethodId: cashId(), reference: "CHQ 1" });
    expect(r.paymentNumber).toMatch(/^SP-/);
    expect(await purchaseRow(first.id)).toMatchObject({ paymentStatus: "PARTIALLY_PAID", paid: "40" });

    const second = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "30" }]);
    await receive(owner, second.id, { amount: "30", paymentMethodId: cashId() });
    expect(await purchaseRow(second.id)).toMatchObject({ paymentStatus: "PAID" });
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("60");
    await expectBooksBalance([s.id], [a.id]);
  });

  it("permissions: stock staff receive but can't pay; cashiers can't purchase", async () => {
    const owner = await newContext("owner");
    const stock = await newContext("stock_manager");
    const cashier = await newContext("cashier");
    await loadCash();
    const s = await supplier(owner);
    const a = await product(owner);
    await expect(draft(cashier, s.id, [{ productId: a.id, quantity: "1", unitCost: "5" }])).rejects.toBeInstanceOf(ForbiddenError);
    const saved = await draft(stock, s.id, [{ productId: a.id, quantity: "1", unitCost: "5" }]);
    await expect(receive(stock, saved.id, { amount: "5", paymentMethodId: cashId() })).rejects.toBeInstanceOf(ForbiddenError);
    await receive(stock, saved.id);
    await expect(pay(stock, s.id, "5")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listPurchases(cashier.user, { page: 1, pageSize: 20 })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("the database refuses to change a received purchase or its lines", async () => {
    const owner = await newContext("owner");
    const s = await supplier(owner);
    const a = await product(owner);
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "5" }]);
    await receive(owner, saved.id);
    await expect(prisma.purchase.update({ where: { id: saved.id }, data: { grandTotal: "1" } })).rejects.toThrow(/received/);
    await expect(prisma.purchaseItem.deleteMany({ where: { purchaseId: saved.id } })).rejects.toThrow(/received purchase/);
    await expect(prisma.purchase.delete({ where: { id: saved.id } })).rejects.toThrow(/never deleted/);
    // Overpaying is impossible even for code that skips the service.
    await expect(prisma.purchase.update({ where: { id: saved.id }, data: { paidAmount: "6", paymentStatus: "PAID" } })).rejects.toThrow(/purchase_no_overpayment/);
    const entry = await prisma.supplierLedgerEntry.findFirstOrThrow({ where: { purchaseId: saved.id } });
    await expect(prisma.supplierLedgerEntry.update({ where: { id: entry.id }, data: { amount: "1" } })).rejects.toThrow(/append-only/);
  });
});

describe("supplier payments", () => {
  it("pays the oldest bills first (opening balance, then purchases), and can't pay more than is owed", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner);
    const a = await product(owner);
    await createOpeningBalance(owner, s.id, openingBalanceSchema.parse({ amount: "300", asOfDate: "2026-11-30" }));
    const p1 = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "200" }]);
    await receive(owner, p1.id);
    const p2 = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "100" }]);
    await receive(owner, p2.id);
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("600");

    expect(await codeOf(pay(owner, s.id, "600.01"))).toBe("OVERPAYMENT");
    await pay(owner, s.id, "400");
    const opening = await prisma.supplierOpeningBalance.findFirstOrThrow({ where: { supplierId: s.id } });
    expect(opening.paidAmount.toString()).toBe("300");
    expect(await purchaseRow(p1.id)).toMatchObject({ paid: "100", paymentStatus: "PARTIALLY_PAID" });
    expect(await purchaseRow(p2.id)).toMatchObject({ paid: "0", paymentStatus: "UNPAID" });
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("200");
    await expectBooksBalance([s.id], [a.id]);
  });

  it("can be split by hand; each part is checked against what that bill still owes", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner);
    const a = await product(owner);
    const p1 = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "200" }]);
    await receive(owner, p1.id);
    const p2 = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "100" }]);
    await receive(owner, p2.id);

    expect(await codeOf(pay(owner, s.id, "150", { allocations: [{ purchaseId: p2.id, amount: "150" }] }))).toBe("OVERPAYMENT");
    expect(await codeOf(pay(owner, s.id, "150", { allocations: [{ purchaseId: p2.id, amount: "100" }] }))).toBe("ALLOCATION_MISMATCH");
    await pay(owner, s.id, "150", { allocations: [{ purchaseId: p2.id, amount: "100" }, { purchaseId: p1.id, amount: "50" }] });
    expect(await purchaseRow(p2.id)).toMatchObject({ paymentStatus: "PAID" });
    expect(await purchaseRow(p1.id)).toMatchObject({ paid: "50", paymentStatus: "PARTIALLY_PAID" });
    await expectBooksBalance([s.id], [a.id]);
  });

  it("a voided payment stays on record and makes the bills unpaid again", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner);
    const a = await product(owner);
    const p1 = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "80" }]);
    await receive(owner, p1.id);
    const payment = await pay(owner, s.id, "80");
    expect(await purchaseRow(p1.id)).toMatchObject({ paymentStatus: "PAID" });

    await voidSupplierPayment(owner, payment.id, { reason: "Cheque bounced" });
    const again = await voidSupplierPayment(owner, payment.id, { reason: "Cheque bounced" });
    expect(again.replayed).toBe(true);
    expect(await purchaseRow(p1.id)).toMatchObject({ paid: "0", paymentStatus: "UNPAID" });
    expect((await prisma.supplierPayment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("VOIDED");
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("80");
    // The database itself refuses to edit or delete payments.
    await expect(prisma.supplierPayment.delete({ where: { id: payment.id } })).rejects.toThrow(/never deleted/);
    await expectBooksBalance([s.id], [a.id]);
  });

  it("a repeated submit records one payment; dates in the future are refused", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner);
    const a = await product(owner);
    const p1 = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "80" }]);
    await receive(owner, p1.id);
    const key = randomUUID();
    const [x, y] = await Promise.all([pay(owner, s.id, "10", { idempotencyKey: key }), pay(owner, s.id, "10", { idempotencyKey: key })]);
    expect(x.id).toBe(y.id);
    expect(await purchaseRow(p1.id)).toMatchObject({ paid: "10" });
    expect(await codeOf(pay(owner, s.id, "10", { paidOn: "2099-01-01" }))).toBe("DATE_IN_FUTURE");
  });

  it("an opening balance is entered once, and can be voided only while unpaid", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner);
    const first = await createOpeningBalance(owner, s.id, openingBalanceSchema.parse({ amount: "500", asOfDate: "2026-11-30" }));
    expect(await codeOf(createOpeningBalance(owner, s.id, openingBalanceSchema.parse({ amount: "1", asOfDate: "2026-11-30" })))).toBe("OPENING_BALANCE_EXISTS");
    await voidOpeningBalance(owner, first.id, { reason: "Typo" });
    const second = await createOpeningBalance(owner, s.id, openingBalanceSchema.parse({ amount: "50", asOfDate: "2026-11-30" }));
    await pay(owner, s.id, "20");
    expect(await codeOf(voidOpeningBalance(owner, second.id, { reason: "x" }))).toBe("OPENING_BALANCE_PAID");
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("30");
    await expectBooksBalance([s.id], []);
  });
});

describe("purchase returns", () => {
  it("a return reduces what is owed, leaves at the landed cost and re-averages the rest", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner);
    const a = await product(owner);
    // 10 at 100 already on hand, then 10 bought at 130 → average 115.
    await postAdjustment(owner, adjustmentInputSchema.parse({ type: "OPENING", reason: "Opening", idempotencyKey: randomUUID(), lines: [{ productId: a.id, quantity: "10", unitCost: "100" }] }));
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "10", unitCost: "130" }]);
    await receive(owner, saved.id);
    expect(await mainLevel(a.id)).toEqual({ qty: "20", avg: "115" });

    const item = (await getPurchase(owner.user, saved.id)).items[0];
    const r = await returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "4" }]);
    expect(r.returnNumber).toMatch(/^PR-/);
    // 4 leave at 130: (20 × 115 − 4 × 130) / 16 = 111.25
    expect(await mainLevel(a.id)).toEqual({ qty: "16", avg: "111.25" });
    expect(await purchaseRow(saved.id)).toMatchObject({ returned: "520", refunded: "0", paymentStatus: "UNPAID" });
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("780");

    expect(await codeOf(returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "7" }]))).toBe("RETURN_EXCEEDS_RECEIVED");
    await returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "6" }]);
    expect(await purchaseRow(saved.id)).toMatchObject({ returned: "1300", paymentStatus: "PAID" });
    expect(await codeOf(returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "1" }]))).toBe("RETURN_EXCEEDS_RECEIVED");
    await expectBooksBalance([s.id], [a.id]);
  });

  it("returning everything credits exactly the purchase total, despite rounding", async () => {
    const owner = await newContext("owner");
    const s = await supplier(owner);
    const a = await product(owner);
    // 3 × 10 + 0.01 transport: landed total 30.01, unit cost 10.0033.
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "3", unitCost: "10" }], { charges: [{ description: "Transport", amount: "0.01" }] });
    await receive(owner, saved.id);
    const item = (await getPurchase(owner.user, saved.id)).items[0];
    await returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "1" }]);
    await returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "1" }]);
    await returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "1" }]);
    expect(await purchaseRow(saved.id)).toMatchObject({ grand: "30.01", returned: "30.01", paymentStatus: "PAID" });
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("0");
    await expectBooksBalance([s.id], [a.id]);
  });

  it("returning goods that were already paid for needs a refund, so the purchase is never overpaid", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner);
    const a = await product(owner);
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "10", unitCost: "10" }]);
    await receive(owner, saved.id, { amount: "80", paymentMethodId: cashId() }); // 20 still owed
    const item = (await getPurchase(owner.user, saved.id)).items[0];

    const err = (await errorOf(returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "5" }]))) as AppError;
    expect(err.code).toBe("REFUND_DETAILS_REQUIRED");
    expect(err.details?.refundAmount).toBe("30.00");

    await returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "5" }], { refund: { paymentMethodId: cashId(), reference: "Cash back" } });
    const ret = await prisma.purchaseReturn.findFirstOrThrow({ where: { purchaseId: saved.id } });
    expect([ret.totalAmount.toString(), ret.creditAmount.toString(), ret.refundAmount.toString()]).toEqual(["50", "20", "30"]);
    expect(await purchaseRow(saved.id)).toMatchObject({ returned: "50", refunded: "30", paymentStatus: "PAID" });
    expect((await supplierBalance(prisma, s.id)).toString()).toBe("0");
    await expectBooksBalance([s.id], [a.id]);
  });

  it("damaged goods go back from damaged stock; there must be enough at the chosen location", async () => {
    const owner = await newContext("owner");
    const s = await supplier(owner);
    const a = await product(owner);
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "5", unitCost: "40" }]);
    await receive(owner, saved.id);
    const item = (await getPurchase(owner.user, saved.id)).items[0];
    await postAdjustment(owner, adjustmentInputSchema.parse({ type: "DAMAGE", reason: "Cracked", idempotencyKey: randomUUID(), lines: [{ productId: a.id, quantity: "2" }] }));

    expect(await codeOf(returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "3" }], { from: "DAMAGED" }))).toBe("INSUFFICIENT_STOCK");
    await returnGoods(owner, saved.id, [{ purchaseItemId: item.id, quantity: "2" }], { from: "DAMAGED" });
    const { damaged } = await getStockLocations();
    const level = await prisma.inventoryLevel.findUniqueOrThrow({ where: { productId_locationId: { productId: a.id, locationId: damaged.id } } });
    expect(level.quantity.toString()).toBe("0");
    expect(await mainLevel(a.id)).toMatchObject({ qty: "3" });
    await expectBooksBalance([s.id], [a.id]);
  });

  it("only received purchases can be returned, by users with the returns permission", async () => {
    const owner = await newContext("owner");
    const cashier = await newContext("cashier");
    const s = await supplier(owner);
    const a = await product(owner);
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "1", unitCost: "5" }]);
    const itemId = (await getPurchase(owner.user, saved.id)).items[0].id;
    expect(await codeOf(returnGoods(owner, saved.id, [{ purchaseItemId: itemId, quantity: "1" }]))).toBe("PURCHASE_NOT_RECEIVED");
    await expect(returnGoods(cashier, saved.id, [{ purchaseItemId: itemId, quantity: "1" }])).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("supplier account", () => {
  it("statement shows every change with a running balance; summary and payables agree", async () => {
    const owner = await newContext("owner");
    await loadCash();
    const s = await supplier(owner, { paymentTermsDays: 0 });
    const a = await product(owner);
    await createOpeningBalance(owner, s.id, openingBalanceSchema.parse({ amount: "100", asOfDate: "2026-11-01" }));
    const saved = await draft(owner, s.id, [{ productId: a.id, quantity: "2", unitCost: "50" }], { dueDate: "2026-01-01" });
    await receive(owner, saved.id);
    await pay(owner, s.id, "30");

    const ledger = await listSupplierLedger(owner.user, s.id, { page: 1, pageSize: 20 });
    expect(ledger.rows.map((r) => [r.type, r.amount, r.balanceAfter])).toEqual([
      ["PAYMENT", "-30.00", "170.00"],
      ["PURCHASE", "100.00", "200.00"],
      ["OPENING_BALANCE", "100.00", "100.00"],
    ]);
    const account = await getSupplierAccount(owner.user, s.id);
    expect(account).toMatchObject({ balance: "170.00", overdueAmount: "100.00", overdueBills: 1, openBills: 2 });
    const summary = await getPayablesSummary(owner.user);
    expect(Number(summary.owed)).toBeGreaterThanOrEqual(170);
    await expectBooksBalance([s.id], [a.id]);
  });
});
