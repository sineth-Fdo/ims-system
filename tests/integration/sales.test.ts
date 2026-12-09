import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError, ConflictError, ForbiddenError } from "@/lib/errors";
import { productInputSchema, type ProductFormValues } from "@/lib/validations/catalog";
import { customerInputSchema } from "@/lib/validations/parties";
import { adjustmentInputSchema } from "@/lib/validations/inventory";
import { reasonSchema } from "@/lib/validations/common";
import { posCatalogQuery, saleCreateSchema, salesReturnSchema, taxRateInputSchema, type SaleCreateFormValues } from "@/lib/validations/sales";
import { vehicleInputSchema } from "@/lib/validations/vehicles";
import { createProduct, setProductArchived, updateProduct } from "@/services/product.service";
import { createCustomer, updateCustomer } from "@/services/customer.service";
import { getStockLocations } from "@/services/inventory.service";
import { postAdjustment } from "@/services/stock-adjustment.service";
import { updateSetting } from "@/services/settings.service";
import { createTaxRate, updateTaxRate } from "@/services/tax-rate.service";
import { browseSaleProducts, createSale, getSale, getSalesToday, listSales, lookupSaleProducts, posCatalogOptions, voidSale } from "@/services/sale.service";
import { createBrand } from "@/services/brand.service";
import { createCategory } from "@/services/category.service";
import { createMake, createModel, createVehicle } from "@/services/vehicle.service";
import { addFitment } from "@/services/fitment.service";
import { createSalesReturn, getReturnableSale } from "@/services/sales-return.service";
import { findLedgerMismatches } from "@/repositories/inventory.repository";
import { newContext, uniq } from "./helpers";

type Ctx = Awaited<ReturnType<typeof newContext>>;

const product = (ctx: Ctx, overrides: Partial<ProductFormValues> = {}) =>
  createProduct(ctx, productInputSchema.parse({ name: `Brake pad ${uniq()}`, unit: "pcs", sellingPrice: "1500", purchasePrice: "", reorderLevel: "2", ...overrides }));

/** A product with stock on the shop floor, bought in at `cost`. */
async function stocked(ctx: Ctx, qty: string, cost: string, overrides: Partial<ProductFormValues> = {}) {
  const p = await product(ctx, overrides);
  await postAdjustment(ctx, adjustmentInputSchema.parse({ type: "OPENING", reason: "Opening", idempotencyKey: randomUUID(), lines: [{ productId: p.id, quantity: qty, unitCost: cost }] }));
  return p;
}

type SaleLine = { productId: string; quantity: string; discount?: string };
type Payment = { paymentMethodId: string; amount: string; tendered?: string; reference?: string };

const saleInput = (lines: SaleLine[], payments: Payment[], extra: Partial<SaleCreateFormValues> = {}) =>
  saleCreateSchema.parse({ lines, payments, idempotencyKey: randomUUID(), ...extra });

const sell = (ctx: Ctx, lines: SaleLine[], payments: Payment[], extra: Partial<SaleCreateFormValues> = {}) => createSale(ctx, saleInput(lines, payments, extra));

const cashFor = (amount: string, tendered?: string): Payment[] => [{ paymentMethodId: cash, amount, ...(tendered ? { tendered } : {}) }];

const takeBack = (
  ctx: Ctx,
  saleId: string,
  lines: { saleItemId: string; quantity: string; condition?: "SELLABLE" | "DAMAGED" }[],
  extra: Record<string, unknown> = { refund: { paymentMethodId: cash } },
) =>
  createSalesReturn(
    ctx,
    salesReturnSchema.parse({ saleId, reason: "Wrong part", idempotencyKey: randomUUID(), lines: lines.map((l) => ({ condition: "SELLABLE", ...l })), ...extra }),
  );

let cash = "";
let card = "";
let owner: Ctx;

const errorOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected an error");
};
const codeOf = async (p: Promise<unknown>) => ((await errorOf(p)) as AppError).code;

async function level(productId: string, where: "main" | "damaged" = "main") {
  const locations = await getStockLocations();
  const row = await prisma.inventoryLevel.findUnique({ where: { productId_locationId: { productId, locationId: locations[where].id } } });
  return { qty: row?.quantity.toString() ?? "0", avg: row?.averageCost.toString() ?? "0" };
}

const saleRow = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { sortOrder: "asc" } }, payments: true } });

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

beforeAll(async () => {
  owner = await newContext("owner");
  cash = (await prisma.paymentMethod.findUniqueOrThrow({ where: { code: "CASH" } })).id;
  card = (await prisma.paymentMethod.findUniqueOrThrow({ where: { code: "CARD" } })).id;
  // Known rules for these tests (another test file changes the discount limit).
  await updateSetting(owner, "sales", { maxDiscountPercent: 10, defaultCreditDays: 30, returnWindowDays: 0 });
  await updateSetting(owner, "tax", { enabled: false, pricesIncludeTax: true, registrationNumber: null });
});

afterAll(async () => {
  await updateSetting(owner, "sales", { maxDiscountPercent: 10, defaultCreditDays: 30, returnWindowDays: 0 });
  await updateSetting(owner, "tax", { enabled: false, pricesIncludeTax: true, registrationNumber: null });
});

describe("completing a sale", () => {
  it("charges the server's prices, takes the stock out at average cost and numbers the invoice", async () => {
    const cashier = await newContext("cashier");
    const a = await stocked(owner, "10", "900");
    const b = await stocked(owner, "5", "40", { sellingPrice: "75.50" });

    const saved = await sell(cashier, [{ productId: a.id, quantity: "2" }, { productId: b.id, quantity: "3" }], cashFor("3226.50", "5000"));
    expect(saved).toMatchObject({ grandTotal: "3226.50", changeAmount: "1773.50", replayed: false });
    expect(saved.invoiceNumber).toMatch(/^INV-\d{4}-\d{6}$/);

    const sale = await saleRow(saved.id);
    expect([sale.subtotal, sale.discountTotal, sale.taxTotal, sale.grandTotal, sale.paidAmount, sale.costTotal].map(String)).toEqual([
      "3226.5",
      "0",
      "0",
      "3226.5",
      "3226.5",
      "1920",
    ]);
    expect(sale.paymentStatus).toBe("PAID");
    expect(sale.status).toBe("COMPLETED");
    expect(sale.soldById).toBe(cashier.user.id);
    // Each line keeps a snapshot of what was sold and the cost it left at.
    expect(sale.items.map((i) => [i.sku, i.quantity.toString(), i.unitPrice.toString(), i.lineTotal.toString(), i.unitCost.toString(), i.lineCost.toString()])).toEqual([
      [a.sku, "2", "1500", "3000", "900", "1800"],
      [b.sku, "3", "75.5", "226.5", "40", "120"],
    ]);
    expect(sale.payments.map((p) => [p.amount.toString(), p.tenderedAmount?.toString(), p.changeAmount.toString()])).toEqual([["3226.5", "5000", "1773.5"]]);

    expect(await level(a.id)).toEqual({ qty: "8", avg: "900" });
    expect(await level(b.id)).toEqual({ qty: "2", avg: "40" });
    const ledger = await prisma.stockTransaction.findMany({ where: { saleItem: { saleId: saved.id } }, orderBy: { productId: "asc" } });
    expect(ledger.map((t) => t.type)).toEqual(["SALE", "SALE"]);
    expect(await prisma.auditLog.count({ where: { action: "sale.completed", entityId: saved.id } })).toBe(1);
    expect(await findLedgerMismatches(prisma, [a.id, b.id])).toEqual([]);

    // A price change later never alters the sale.
    await updateProduct(owner, a.id, productInputSchema.parse({ name: a.name, sku: a.sku, unit: "pcs", sellingPrice: "1700", reorderLevel: "2" }));
    expect((await saleRow(saved.id)).items[0].unitPrice.toString()).toBe("1500");
  });

  it("refuses when the price changed after the cashier showed the total", async () => {
    const a = await stocked(owner, "5", "100", { sellingPrice: "250" });
    const e = (await errorOf(sell(owner, [{ productId: a.id, quantity: "2" }], cashFor("400"), { expectedTotal: "400" }))) as AppError;
    expect(e.code).toBe("PRICES_CHANGED");
    expect(e.details?.grandTotal).toBe("500.00");
    expect(await level(a.id)).toEqual({ qty: "5", avg: "100" });
    // With the right expected total it goes through.
    await sell(owner, [{ productId: a.id, quantity: "2" }], cashFor("500"), { expectedTotal: "500" });
  });

  it("shares a bill discount across lines in whole cents and keeps the bill equal to its lines", async () => {
    const a = await stocked(owner, "5", "10", { sellingPrice: "100" });
    const b = await stocked(owner, "5", "10", { sellingPrice: "33.33" });
    const c = await stocked(owner, "5", "10", { sellingPrice: "66.67" });
    // 100 + 33.33 + 66.67 = 200, 5 off the bill (2.5%) and 3 off line a.
    const saved = await sell(owner, [{ productId: a.id, quantity: "1", discount: "3" }, { productId: b.id, quantity: "1" }, { productId: c.id, quantity: "1" }], cashFor("192"), {
      discountAmount: "5",
    });
    const sale = await saleRow(saved.id);
    expect(sale.discountAmount.toString()).toBe("5");
    expect(sale.discountTotal.toString()).toBe("8");
    const shares = sale.items.map((i) => i.billDiscountShare.toNumber());
    expect(shares.reduce((s, x) => s + x, 0)).toBeCloseTo(5, 10);
    expect(sale.items.reduce((s, i) => s + i.lineTotal.toNumber(), 0)).toBeCloseTo(192, 10);
  });

  it("limits discounts to the configured percentage unless the user may override it", async () => {
    const cashier = await newContext("cashier");
    const manager = await newContext("manager");
    const a = await stocked(owner, "10", "500", { sellingPrice: "1000" });

    // 10% exactly is fine, on a line or on the bill.
    await sell(cashier, [{ productId: a.id, quantity: "1", discount: "100" }], cashFor("900"));
    await sell(cashier, [{ productId: a.id, quantity: "1" }], cashFor("900"), { discountAmount: "100" });

    const onLine = (await errorOf(sell(cashier, [{ productId: a.id, quantity: "1", discount: "150" }], cashFor("850")))) as AppError;
    expect(onLine.code).toBe("DISCOUNT_LIMIT");
    expect(Object.keys(onLine.details?.fieldErrors as object)).toEqual(["lines.0.discount"]);
    const onBill = (await errorOf(sell(cashier, [{ productId: a.id, quantity: "1" }], cashFor("850"), { discountAmount: "150" }))) as AppError;
    expect(Object.keys(onBill.details?.fieldErrors as object)).toEqual(["discountAmount"]);
    // Line + bill discounts add up.
    expect(await codeOf(sell(cashier, [{ productId: a.id, quantity: "1", discount: "60" }], cashFor("880"), { discountAmount: "60" }))).toBe("DISCOUNT_LIMIT");

    const saved = await sell(manager, [{ productId: a.id, quantity: "1", discount: "300" }], cashFor("700"));
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "sale.completed", entityId: saved.id } });
    expect(audit.changes).toMatchObject({ discountAboveLimit: true, maxDiscountPercent: 10 });

    // More discount than the line is worth is never possible.
    expect(await codeOf(sell(manager, [{ productId: a.id, quantity: "1", discount: "1001" }], []))).toBe("DISCOUNT_TOO_LARGE");
  });

  it("records a sale below cost in the audit log", async () => {
    const manager = await newContext("manager");
    const a = await stocked(owner, "3", "800", { sellingPrice: "1000" });
    const saved = await sell(manager, [{ productId: a.id, quantity: "1", discount: "300" }], cashFor("700"));
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "sale.completed", entityId: saved.id } });
    expect(audit.changes).toMatchObject({ soldBelowCost: [a.sku] });
  });

  it("checks every line's stock first and lists all shortages, writing nothing", async () => {
    const a = await stocked(owner, "2", "10");
    const b = await stocked(owner, "1", "10");
    const c = await product(owner); // never had stock
    const before = await prisma.sale.count();
    const e = (await errorOf(
      sell(owner, [{ productId: a.id, quantity: "1" }, { productId: b.id, quantity: "2" }, { productId: c.id, quantity: "1" }], cashFor("6000")),
    )) as AppError;
    expect(e.code).toBe("INSUFFICIENT_STOCK");
    expect((e.details?.shortages as { productId: string; available: string }[]).map((s) => [s.productId, s.available])).toEqual([
      [b.id, "1"],
      [c.id, "0"],
    ]);
    expect(Object.keys(e.details?.fieldErrors as object)).toEqual(["lines.1.quantity", "lines.2.quantity"]);
    expect(await prisma.sale.count()).toBe(before);
    expect(await level(a.id)).toEqual({ qty: "2", avg: "10" });
  });

  it("refuses inactive, archived and unpriced products and fractions of whole-unit products", async () => {
    const inactive = await stocked(owner, "2", "10");
    await updateProduct(owner, inactive.id, productInputSchema.parse({ name: inactive.name, sku: inactive.sku, unit: "pcs", sellingPrice: "1500", reorderLevel: "2", status: "INACTIVE" }));
    expect(await codeOf(sell(owner, [{ productId: inactive.id, quantity: "1" }], cashFor("1500")))).toBe("PRODUCT_NOT_SELLABLE");

    const archived = await product(owner);
    await setProductArchived(owner, archived.id, true);
    expect(await codeOf(sell(owner, [{ productId: archived.id, quantity: "1" }], cashFor("1500")))).toBe("PRODUCT_NOT_SELLABLE");

    const free = await stocked(owner, "2", "10", { sellingPrice: "0" });
    expect(await codeOf(sell(owner, [{ productId: free.id, quantity: "1" }], []))).toBe("PRICE_NOT_SET");

    const whole = await stocked(owner, "5", "10");
    expect(await codeOf(sell(owner, [{ productId: whole.id, quantity: "1.5" }], cashFor("2250")))).toBe("WHOLE_UNITS_ONLY");
    const oil = await stocked(owner, "10", "100", { unit: "L", allowFractionalQty: true, sellingPrice: "200" });
    await sell(owner, [{ productId: oil.id, quantity: "2.5" }], cashFor("500"));
    expect((await level(oil.id)).qty).toBe("7.5");
  });

  it("needs the payments to cover the bill exactly; only cash may give change", async () => {
    const a = await stocked(owner, "10", "100", { sellingPrice: "1000" });
    expect(await codeOf(sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("900")))).toBe("PAYMENT_SHORT");
    expect(await codeOf(sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("1100")))).toBe("PAYMENT_TOO_MUCH");
    expect(await codeOf(sell(owner, [{ productId: a.id, quantity: "1" }], [{ paymentMethodId: card, amount: "1000", tendered: "1200" }]))).toBe("CHANGE_CASH_ONLY");

    const split = await sell(owner, [{ productId: a.id, quantity: "2" }], [
      { paymentMethodId: card, amount: "1200", reference: "APPR 1234" },
      { paymentMethodId: cash, amount: "800", tendered: "1000" },
    ]);
    expect(split.changeAmount).toBe("200.00");
    const sale = await getSale(owner.user, split.id);
    expect(sale.payments.map((p) => [p.paymentMethod.name, p.amount.toString()])).toEqual([
      ["Card", "1200"],
      ["Cash", "800"],
    ]);
  });

  it("sells to registered customers or walk-ins, never to inactive customers", async () => {
    const a = await stocked(owner, "10", "100", { sellingPrice: "100" });
    const customer = await createCustomer(owner, customerInputSchema.parse({ name: `Garage ${uniq()}` }));
    const toCustomer = await sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("100"), { customerId: customer.id });
    expect((await saleRow(toCustomer.id)).customerId).toBe(customer.id);
    expect((await listSales(owner.user, { page: 1, pageSize: 20, customerId: customer.id })).rows.map((r) => r.id)).toEqual([toCustomer.id]);

    const walkIn = await sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("100"), { walkInName: "Kamal", walkInPhone: "077 123 4567" });
    expect((await saleRow(walkIn.id)).walkInName).toBe("Kamal");

    expect(() => saleInput([{ productId: a.id, quantity: "1" }], cashFor("100"), { customerId: customer.id, walkInName: "Kamal" })).toThrow();

    await updateCustomer(owner, customer.id, customerInputSchema.parse({ name: customer.name, isActive: false }));
    expect(await codeOf(sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("100"), { customerId: customer.id }))).toBe("CUSTOMER_INACTIVE");
  });

  it("returns the first sale for a repeated submit, even when both arrive at once", async () => {
    const cashier = await newContext("cashier");
    const a = await stocked(owner, "10", "100", { sellingPrice: "100" });
    const body = saleInput([{ productId: a.id, quantity: "3" }], cashFor("300", "500"));
    const [first, second] = await Promise.all([createSale(cashier, body), createSale(cashier, body)]);
    expect(first.id).toBe(second.id);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
    expect(second.changeAmount).toBe("200.00");
    expect(await prisma.sale.count({ where: { idempotencyKey: body.idempotencyKey } })).toBe(1);
    expect((await level(a.id)).qty).toBe("7");
    // The same key from another user is a different form: refused.
    expect(await errorOf(createSale(owner, body))).toBeInstanceOf(ConflictError);
  });

  it("sells the last unit only once when two tills try at the same moment", async () => {
    const a = await stocked(owner, "1", "100", { sellingPrice: "100" });
    const results = await Promise.allSettled([sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("100")), sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("100"))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((failed.reason as AppError).code).toBe("INSUFFICIENT_STOCK");
    expect((await level(a.id)).qty).toBe("0");
    expect(await findLedgerMismatches(prisma, [a.id])).toEqual([]);
  });

  it("keeps costs from users who may not see them, and enforces permissions", async () => {
    const cashier = await newContext("cashier");
    const stock = await newContext("stock_manager");
    const a = await stocked(owner, "5", "100", { sellingPrice: "150" });
    const saved = await sell(cashier, [{ productId: a.id, quantity: "1" }], cashFor("150"));

    const seen = await getSale(cashier.user, saved.id);
    expect(seen.costTotal).toBeNull();
    expect(seen.items[0].unitCost).toBeNull();
    expect(seen).not.toHaveProperty("idempotencyKey");
    expect((await getSale(owner.user, saved.id)).items[0].unitCost?.toString()).toBe("100");
    expect((await getSalesToday(cashier.user)).grossProfit).toBeNull();
    expect((await lookupSaleProducts(cashier.user, { ids: [a.id] }))[0].averageCost).toBeNull();

    expect(await errorOf(sell(stock, [{ productId: a.id, quantity: "1" }], cashFor("150")))).toBeInstanceOf(ForbiddenError);
    expect(await errorOf(voidSale(cashier, saved.id, reasonSchema.parse({ reason: "Mistake" })))).toBeInstanceOf(ForbiddenError);
  });
});

describe("till search", () => {
  it("finds by SKU, name or part number, exact matches first, and flags unsellable products by id", async () => {
    const tag = uniq();
    const exact = await stocked(owner, "1", "10", { name: `Spark plug ${tag}`, sku: `SP-${tag}`.toUpperCase(), manufacturerPartNumber: `BKR6E-${tag}` });
    const other = await product(owner, { name: `Spark plug wire SP-${tag}` });

    const bySku = await lookupSaleProducts(owner.user, { q: `SP-${tag}`, ids: [] });
    expect(bySku[0].id).toBe(exact.id);
    expect(bySku.map((r) => r.id)).toContain(other.id);
    expect((await lookupSaleProducts(owner.user, { q: `bkr6e${tag}`, ids: [] })).map((r) => r.id)).toEqual([exact.id]);

    await updateProduct(owner, other.id, productInputSchema.parse({ name: other.name, sku: other.sku, unit: "pcs", sellingPrice: "1500", reorderLevel: "2", status: "INACTIVE" }));
    expect((await lookupSaleProducts(owner.user, { q: `wire SP-${tag}`, ids: [] })).map((r) => r.id)).toEqual([]);
    const byId = await lookupSaleProducts(owner.user, { ids: [exact.id, other.id] });
    expect(Object.fromEntries(byId.map((r) => [r.id, r.sellable]))).toEqual({ [exact.id]: true, [other.id]: false });
  });
});

describe("till product grid", () => {
  const browse = (ctx: Ctx, query: Record<string, unknown>) => browseSaleProducts(ctx.user, posCatalogQuery.parse(query));
  const ids = async (ctx: Ctx, query: Record<string, unknown>) => (await browse(ctx, { sort: "name", ...query })).rows.map((r) => r.id);

  it("searches, pages with a total, puts an exact code first and leaves out what can't be sold", async () => {
    const tag = uniq();
    const made = [];
    for (let i = 1; i <= 7; i++) made.push(await stocked(owner, "3", "10", { name: `Grid pad ${tag} ${i}`, sku: `GP${i}-${tag}`.toUpperCase() }));
    const inactive = await product(owner, { name: `Grid pad ${tag} off`, status: "INACTIVE" });
    const archived = await product(owner, { name: `Grid pad ${tag} archived` });
    await setProductArchived(owner, archived.id, true);

    const first = await browse(owner, { q: `grid pad ${tag}`, sort: "name", pageSize: 6 });
    expect(first.total).toBe(7);
    expect(first.rows.map((r) => r.id)).toEqual(made.slice(0, 6).map((p) => p.id));
    const second = await browse(owner, { q: `grid pad ${tag}`, sort: "name", pageSize: 6, page: 2 });
    expect(second.rows.map((r) => r.id)).toEqual([made[6].id]);
    expect([...first.rows, ...second.rows].map((r) => r.id)).not.toContain(inactive.id);

    // A scanned SKU lands on top whatever the sort, flagged so the till adds it at once.
    const scan = await browse(owner, { q: made[4].sku, sort: "price_desc" });
    expect(scan.rows[0]).toMatchObject({ id: made[4].id, exact: true, sellable: true, stock: "3" });

    expect(await browse(owner, { q: `nothing-${tag}` })).toEqual({ rows: [], total: 0, page: 1, pageSize: 24 });
  });

  it("filters by category (with subcategories), brand and stock, and flags low stock", async () => {
    const tag = uniq();
    const root = await createCategory(owner, { name: `Grid brakes ${tag}`, parentId: null, description: null, sortOrder: 0, isActive: true });
    const child = await createCategory(owner, { name: "Pads", parentId: root.id, description: null, sortOrder: 0, isActive: true });
    const brand = await createBrand(owner, { name: `Grid brand ${tag}`, isActive: true });
    const inRoot = await stocked(owner, "1", "10", { name: `Disc ${tag}`, categoryId: root.id, brandId: brand.id, reorderLevel: "2" });
    const inChild = await product(owner, { name: `Pad ${tag}`, categoryId: child.id, brandId: brand.id });
    await stocked(owner, "5", "10", { name: `Other ${tag}` });

    expect((await ids(owner, { categoryId: root.id })).sort()).toEqual([inRoot.id, inChild.id].sort());
    expect(await ids(owner, { categoryId: child.id })).toEqual([inChild.id]);
    expect((await ids(owner, { brandId: brand.id })).sort()).toEqual([inRoot.id, inChild.id].sort());
    expect(await ids(owner, { brandId: brand.id, inStock: "true" })).toEqual([inRoot.id]);

    const rows = (await browse(owner, { brandId: brand.id, sort: "stock" })).rows;
    expect(rows.map((r) => [r.id, r.stock, r.lowStock])).toEqual([
      [inRoot.id, "1", true],
      [inChild.id, "0", false],
    ]);
  });

  it("filters by the vehicle a part fits: make, model and year", async () => {
    const tag = uniq();
    const make = await createMake(owner, { name: `Grid make ${tag}`, isActive: true });
    const axio = await createModel(owner, { makeId: make.id, name: "Axio", isActive: true });
    const vitz = await createModel(owner, { makeId: make.id, name: "Vitz", isActive: true });
    const nze141 = await createVehicle(owner, vehicleInputSchema.parse({ modelId: axio.id, chassisCode: "NZE141", yearFrom: 2006, yearTo: 2012 }));
    const ksp90 = await createVehicle(owner, vehicleInputSchema.parse({ modelId: vitz.id, chassisCode: "KSP90", yearFrom: 2005, yearTo: "" }));
    const axioPad = await product(owner, { name: `Pad ${tag}` });
    const vitzPad = await product(owner, { name: `Pad ${tag} small` });
    await addFitment(owner, axioPad.id, { vehicleId: nze141.id, position: "ANY", notes: null });
    await addFitment(owner, vitzPad.id, { vehicleId: ksp90.id, position: "ANY", notes: null });

    expect(await ids(owner, { makeId: make.id })).toEqual([axioPad.id, vitzPad.id]);
    expect(await ids(owner, { makeId: make.id, modelId: vitz.id })).toEqual([vitzPad.id]);
    expect(await ids(owner, { makeId: make.id, year: 2010 })).toEqual([axioPad.id, vitzPad.id]);
    expect(await ids(owner, { makeId: make.id, year: 2020 })).toEqual([vitzPad.id]); // no end year: still produced
    expect(await ids(owner, { modelId: axio.id, year: 2015 })).toEqual([]);
  });

  it("sorts by best sellers, price and stock, and shows the first photo", async () => {
    const tag = uniq();
    const cheap = await stocked(owner, "20", "10", { name: `Sorted ${tag} a`, sellingPrice: "100" });
    const dear = await stocked(owner, "2", "10", { name: `Sorted ${tag} b`, sellingPrice: "900" });
    const mid = await stocked(owner, "8", "10", { name: `Sorted ${tag} c`, sellingPrice: "500" });
    await sell(owner, [{ productId: mid.id, quantity: "3" }], cashFor("1500"));
    await sell(owner, [{ productId: dear.id, quantity: "1" }], cashFor("900"));
    const voided = await sell(owner, [{ productId: cheap.id, quantity: "9" }], cashFor("900"));
    await voidSale(owner, voided.id, reasonSchema.parse({ reason: "Mistake" })); // voided sales don't count

    const order = async (sort: string) => (await browse(owner, { q: `sorted ${tag}`, sort })).rows.map((r) => r.id);
    expect(await order("popular")).toEqual([mid.id, dear.id, cheap.id]);
    expect(await order("price_asc")).toEqual([cheap.id, mid.id, dear.id]);
    expect(await order("price_desc")).toEqual([dear.id, mid.id, cheap.id]);
    expect(await order("stock")).toEqual([cheap.id, mid.id, dear.id]);

    for (const [sortOrder, name] of [[1, "second"], [0, "first"]] as const) {
      await prisma.productImage.create({
        data: { productId: cheap.id, storagePath: `products/${tag}/${name}.webp`, thumbPath: `products/${tag}/${name}-thumb.webp`, mimeType: "image/webp", sizeBytes: 10, sortOrder },
      });
    }
    const rows = (await browse(owner, { q: `sorted ${tag}`, sort: "name" })).rows;
    expect(rows.map((r) => r.thumbPath)).toEqual([`products/${tag}/first-thumb.webp`, null, null]);
  });

  it("is for those who sell: costs stay hidden from cashiers, and the filters come with it", async () => {
    const tag = uniq();
    const cashier = await newContext("cashier");
    const stock = await newContext("stock_manager");
    const p = await stocked(owner, "1", "75", { name: `Guarded ${tag}` });
    expect((await browse(cashier, { q: `guarded ${tag}` })).rows[0]).toMatchObject({ id: p.id, averageCost: null });
    expect((await browse(owner, { q: `guarded ${tag}` })).rows[0].averageCost).toBe("75");
    expect(await errorOf(browse(stock, {}))).toBeInstanceOf(ForbiddenError);
    expect(await errorOf(posCatalogOptions(stock.user))).toBeInstanceOf(ForbiddenError);

    const brand = await createBrand(owner, { name: `Opt brand ${tag}`, isActive: true });
    const hidden = await createBrand(owner, { name: `Opt hidden ${tag}`, isActive: false });
    const make = await createMake(owner, { name: `Opt make ${tag}`, isActive: true });
    const model = await createModel(owner, { makeId: make.id, name: "Model", isActive: true });
    const options = await posCatalogOptions(cashier.user);
    expect(options.brands).toContainEqual({ value: brand.id, label: brand.name });
    expect(options.brands.map((b) => b.value)).not.toContain(hidden.id);
    expect(options.makes).toContainEqual({ id: make.id, name: make.name });
    expect(options.models).toContainEqual({ id: model.id, name: "Model", makeId: make.id });
  });
});

describe("voiding a sale", () => {
  it("puts the stock back at the cost it left at and drops the sale from the takings", async () => {
    const manager = await newContext("manager");
    const a = await stocked(owner, "10", "100", { sellingPrice: "300" });
    const saved = await sell(owner, [{ productId: a.id, quantity: "4" }], cashFor("1200"));
    // New stock at another cost moves the average in between.
    await postAdjustment(owner, adjustmentInputSchema.parse({ type: "FOUND", reason: "Found", idempotencyKey: randomUUID(), lines: [{ productId: a.id, quantity: "6", unitCost: "200" }] }));
    expect(await level(a.id)).toEqual({ qty: "12", avg: "150" });

    const before = await getSalesToday(owner.user);
    const voided = await voidSale(manager, saved.id, reasonSchema.parse({ reason: "Rang up twice" }));
    expect(voided.replayed).toBe(false);
    // 4 units back at 100: (12 × 150 + 4 × 100) / 16 = 137.5
    expect(await level(a.id)).toEqual({ qty: "16", avg: "137.5" });

    const sale = await saleRow(saved.id);
    expect(sale.status).toBe("VOIDED");
    expect(sale.voidReason).toBe("Rang up twice");
    expect(sale.voidedById).toBe(manager.user.id);
    const rows = await prisma.stockTransaction.findMany({ where: { saleItem: { saleId: saved.id } }, orderBy: { id: "asc" } });
    expect(rows.map((r) => [r.type, r.quantityChange.toString(), r.unitCost.toString()])).toEqual([
      ["SALE", "-4", "100"],
      ["SALE_VOID", "4", "100"],
    ]);
    expect(rows[1].reversalOfId).toBe(rows[0].id);

    const after = await getSalesToday(owner.user);
    expect(after.count).toBe(before.count - 1);
    expect(Number(after.total)).toBeCloseTo(Number(before.total) - 1200, 2);

    // Again: nothing changes.
    expect((await voidSale(manager, saved.id, reasonSchema.parse({ reason: "Again" }))).replayed).toBe(true);
    expect((await level(a.id)).qty).toBe("16");
    expect(await codeOf(takeBack(owner, saved.id, [{ saleItemId: sale.items[0].id, quantity: "1" }]))).toBe("SALE_VOIDED");
    expect(await findLedgerMismatches(prisma, [a.id])).toEqual([]);
  });

  it("only voids today's sales without returns", async () => {
    const a = await stocked(owner, "10", "100", { sellingPrice: "300" });
    const old = await sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("300"));
    expect(await daysLater(1, () => codeOf(voidSale(owner, old.id, reasonSchema.parse({ reason: "Late" }))))).toBe("VOID_PERIOD_CLOSED");

    const returned = await sell(owner, [{ productId: a.id, quantity: "2" }], cashFor("600"));
    const item = (await saleRow(returned.id)).items[0];
    await takeBack(owner, returned.id, [{ saleItemId: item.id, quantity: "1" }]);
    expect(await codeOf(voidSale(owner, returned.id, reasonSchema.parse({ reason: "Mistake" })))).toBe("SALE_HAS_RETURNS");
  });
});

describe("customer returns", () => {
  it("refunds what the customer paid per unit and gives back exactly the line total in parts", async () => {
    const a = await stocked(owner, "10", "100", { sellingPrice: "100" });
    // 3 × 100 − 10 discount = 290: a third is 96.67, the rest 193.33.
    const saved = await sell(owner, [{ productId: a.id, quantity: "3", discount: "10" }], cashFor("290"));
    const item = (await saleRow(saved.id)).items[0];

    const first = await takeBack(owner, saved.id, [{ saleItemId: item.id, quantity: "1" }]);
    expect(first.refundAmount).toBe("96.67");
    const second = await takeBack(owner, saved.id, [{ saleItemId: item.id, quantity: "2" }]);
    expect(second.refundAmount).toBe("193.33");

    const sale = await saleRow(saved.id);
    expect([sale.returnedAmount, sale.refundedAmount].map(String)).toEqual(["290", "290"]);
    expect(sale.paymentStatus).toBe("PAID");
    const costs = await prisma.salesReturn.findMany({ where: { saleId: saved.id }, select: { costAmount: true } });
    expect(costs.reduce((s, r) => s + r.costAmount.toNumber(), 0)).toBe(300);
    expect(await level(a.id)).toEqual({ qty: "10", avg: "100" });

    expect(await codeOf(takeBack(owner, saved.id, [{ saleItemId: item.id, quantity: "1" }]))).toBe("RETURN_EXCEEDS_SOLD");
    const returnable = await getReturnableSale(owner.user, saved.id);
    expect(returnable.lines[0].remaining).toBe("0");
  });

  it("puts sellable goods back on the shelf and damaged goods into damaged stock, at the sale's cost", async () => {
    const a = await stocked(owner, "10", "100", { sellingPrice: "250" });
    const saved = await sell(owner, [{ productId: a.id, quantity: "4" }], cashFor("1000"));
    await postAdjustment(owner, adjustmentInputSchema.parse({ type: "FOUND", reason: "More", idempotencyKey: randomUUID(), lines: [{ productId: a.id, quantity: "6", unitCost: "160" }] }));
    expect(await level(a.id)).toEqual({ qty: "12", avg: "130" });
    const item = (await saleRow(saved.id)).items[0];

    const r = await takeBack(owner, saved.id, [{ saleItemId: item.id, quantity: "1", condition: "SELLABLE" }]);
    expect(await level(a.id)).toEqual({ qty: "13", avg: "127.6923" });
    await takeBack(owner, saved.id, [{ saleItemId: item.id, quantity: "2", condition: "DAMAGED" }]);
    expect(await level(a.id, "damaged")).toEqual({ qty: "2", avg: "100" });

    const ret = await prisma.salesReturn.findUniqueOrThrow({ where: { id: r.id }, include: { items: true } });
    expect([ret.totalAmount, ret.refundAmount, ret.creditAmount, ret.costAmount].map(String)).toEqual(["250", "250", "0", "100"]);
    expect(ret.refundMethodId).toBe(cash);
    expect(await findLedgerMismatches(prisma, [a.id])).toEqual([]);
  });

  it("needs a refund method when there is money to give back", async () => {
    const a = await stocked(owner, "2", "100", { sellingPrice: "250" });
    const saved = await sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("250"));
    const item = (await saleRow(saved.id)).items[0];
    const e = (await errorOf(takeBack(owner, saved.id, [{ saleItemId: item.id, quantity: "1" }], {}))) as AppError;
    expect(e.code).toBe("REFUND_DETAILS_REQUIRED");
    expect(e.details?.fieldErrors).toHaveProperty(["refund.paymentMethodId"]);
  });

  it("applies the return window; a manager can still take a late return, which is audited", async () => {
    const cashier = await newContext("cashier");
    const manager = await newContext("manager");
    const a = await stocked(owner, "5", "100", { sellingPrice: "250" });
    const saved = await sell(owner, [{ productId: a.id, quantity: "2" }], cashFor("500"));
    const item = (await saleRow(saved.id)).items[0];
    await updateSetting(owner, "sales", { maxDiscountPercent: 10, defaultCreditDays: 30, returnWindowDays: 7 });
    try {
      await daysLater(3, () => takeBack(cashier, saved.id, [{ saleItemId: item.id, quantity: "1" }]));
      expect(await daysLater(10, () => codeOf(takeBack(cashier, saved.id, [{ saleItemId: item.id, quantity: "1" }])))).toBe("RETURN_WINDOW_CLOSED");
      const late = await daysLater(10, () => takeBack(manager, saved.id, [{ saleItemId: item.id, quantity: "1" }]));
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "sale.returned", entityId: late.id } });
      expect(audit.changes).toMatchObject({ afterReturnWindow: true, windowDays: 7 });
    } finally {
      await updateSetting(owner, "sales", { maxDiscountPercent: 10, defaultCreditDays: 30, returnWindowDays: 0 });
    }
  });

  it("returns the first result for a repeated submit", async () => {
    const a = await stocked(owner, "5", "100", { sellingPrice: "250" });
    const saved = await sell(owner, [{ productId: a.id, quantity: "2" }], cashFor("500"));
    const item = (await saleRow(saved.id)).items[0];
    const body = salesReturnSchema.parse({
      saleId: saved.id,
      reason: "Changed mind",
      idempotencyKey: randomUUID(),
      lines: [{ saleItemId: item.id, quantity: "1", condition: "SELLABLE" }],
      refund: { paymentMethodId: cash },
    });
    const [x, y] = await Promise.all([createSalesReturn(owner, body), createSalesReturn(owner, body)]);
    expect(x.id).toBe(y.id);
    expect((await level(a.id)).qty).toBe("4");
  });
});

describe("tax", () => {
  it("works tax out of inclusive prices or adds it on top, per product rate, and snapshots the rate", async () => {
    const tag = uniq();
    const vat = await createTaxRate(owner, taxRateInputSchema.parse({ name: `VAT ${tag}`, rate: "18", isDefault: true }));
    const exempt = await createTaxRate(owner, taxRateInputSchema.parse({ name: `Exempt ${tag}`, rate: "0" }));
    const a = await stocked(owner, "10", "500", { sellingPrice: "1180" });
    const b = await stocked(owner, "10", "100", { sellingPrice: "200", taxRateId: exempt.id });
    try {
      // Off: no tax at all.
      const off = await sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("1180"));
      expect((await saleRow(off.id)).taxTotal.toString()).toBe("0");

      await updateSetting(owner, "tax", { enabled: true, pricesIncludeTax: true, registrationNumber: "VAT-123" });
      const inclusive = await sell(owner, [{ productId: a.id, quantity: "1" }, { productId: b.id, quantity: "1" }], cashFor("1380"));
      const inc = await saleRow(inclusive.id);
      expect([inc.taxTotal, inc.grandTotal].map(String)).toEqual(["180", "1380"]);
      expect(inc.pricesIncludeTax).toBe(true);
      expect(inc.items.map((i) => [i.taxRate.toString(), i.taxAmount.toString(), i.lineTotal.toString()])).toEqual([
        ["18", "180", "1180"],
        ["0", "0", "200"],
      ]);

      await updateSetting(owner, "tax", { enabled: true, pricesIncludeTax: false, registrationNumber: "VAT-123" });
      const exclusive = await sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("1392.40"));
      const exc = await saleRow(exclusive.id);
      expect([exc.subtotal, exc.taxTotal, exc.grandTotal].map(String)).toEqual(["1180", "212.4", "1392.4"]);

      // A rate change only affects new sales.
      await updateTaxRate(owner, vat.id, taxRateInputSchema.parse({ name: vat.name, rate: "15", isDefault: true }));
      expect((await saleRow(exclusive.id)).items[0].taxRate.toString()).toBe("18");

      // Returning a taxed line gives back its tax too.
      const r = await takeBack(owner, inclusive.id, [{ saleItemId: inc.items[0].id, quantity: "1" }]);
      const ret = await prisma.salesReturn.findUniqueOrThrow({ where: { id: r.id } });
      expect([ret.totalAmount, ret.taxAmount].map(String)).toEqual(["1180", "180"]);

    } finally {
      await updateSetting(owner, "tax", { enabled: false, pricesIncludeTax: true, registrationNumber: null });
    }
  });

  it("keeps a single default rate and refuses duplicate names", async () => {
    const tag = uniq();
    const first = await createTaxRate(owner, taxRateInputSchema.parse({ name: `Std ${tag}`, rate: "8", isDefault: true }));
    const second = await createTaxRate(owner, taxRateInputSchema.parse({ name: `New ${tag}`, rate: "10", isDefault: true }));
    expect(await prisma.taxRate.count({ where: { isDefault: true } })).toBe(1);
    expect((await prisma.taxRate.findUniqueOrThrow({ where: { id: first.id } })).isDefault).toBe(false);
    expect((await prisma.taxRate.findUniqueOrThrow({ where: { id: second.id } })).isDefault).toBe(true);
    expect(await errorOf(createTaxRate(owner, taxRateInputSchema.parse({ name: `std ${tag}`, rate: "5" })))).toBeInstanceOf(AppError);
    const cashier = await newContext("cashier");
    expect(await errorOf(createTaxRate(cashier, taxRateInputSchema.parse({ name: `X ${tag}`, rate: "5" })))).toBeInstanceOf(ForbiddenError);
  });
});

describe("database guards", () => {
  it("keeps sales, their lines and payments from being rewritten", async () => {
    const a = await stocked(owner, "5", "100", { sellingPrice: "100" });
    const saved = await sell(owner, [{ productId: a.id, quantity: "1" }], cashFor("100"));
    await expect(prisma.$executeRaw`UPDATE sale SET grand_total = 1, subtotal = 1 WHERE id = ${saved.id}::uuid`).rejects.toThrow();
    await expect(prisma.$executeRaw`UPDATE sale SET notes = 'edited' WHERE id = ${saved.id}::uuid`).rejects.toThrow();
    await expect(prisma.$executeRaw`DELETE FROM sale WHERE id = ${saved.id}::uuid`).rejects.toThrow();
    await expect(prisma.$executeRaw`UPDATE sale_item SET unit_price = 1 WHERE sale_id = ${saved.id}::uuid`).rejects.toThrow();
    await expect(prisma.$executeRaw`DELETE FROM sale_payment WHERE sale_id = ${saved.id}::uuid`).rejects.toThrow();
    // Paid more than the bill: the books would show a negative balance.
    await expect(prisma.$executeRaw`UPDATE sale SET paid_amount = 200 WHERE id = ${saved.id}::uuid`).rejects.toThrow();
    expect((await saleRow(saved.id)).grandTotal.toString()).toBe("100");
  });
});
