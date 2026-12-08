import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import type { PermissionKey, PermissionSubject } from "@/lib/permissions";
import { addDays, localDateString } from "@/lib/dates";
import { dec } from "@/lib/money";
import { periodBounds } from "@/lib/reports/period";
import type { ReportDocument } from "@/lib/reports/table";
import { productInputSchema } from "@/lib/validations/catalog";
import { supplierInputSchema } from "@/lib/validations/parties";
import { adjustmentInputSchema } from "@/lib/validations/inventory";
import { purchaseCreateSchema, receivePurchaseSchema } from "@/lib/validations/purchases";
import { saleCreateSchema, salesReturnSchema } from "@/lib/validations/sales";
import { reportQuery } from "@/lib/validations/reports";
import { REPORT_GROUPS } from "@/lib/reports/catalog";
import { createProduct } from "@/services/product.service";
import { createSupplier } from "@/services/supplier.service";
import { createPurchase, receivePurchase } from "@/services/purchase.service";
import { createSale } from "@/services/sale.service";
import { createSalesReturn } from "@/services/sales-return.service";
import { postAdjustment } from "@/services/stock-adjustment.service";
import { getSetting, updateSetting } from "@/services/settings.service";
import { getStockLocations } from "@/services/inventory.service";
import { getReceivablesSummary } from "@/services/customer-account.service";
import { buildReport } from "@/services/report.service";
import { getSalesInsights } from "@/services/dashboard.service";
import { presetPeriod } from "@/lib/reports/period";
import { localBucketSql } from "@/services/report-support";
import { stockMovement, stockValuation } from "@/services/stock-report.service";
import { newContext, uniq } from "./helpers";

type Ctx = Awaited<ReturnType<typeof newContext>>;

let owner: Ctx;
let cashier: Ctx;
let stockManager: Ctx;
let cash = "";
let today = "";
let timeZone = "";
/** The product of the worked example below. */
let part = { id: "", name: "" };

const report = (user: PermissionSubject, group: string, params: Record<string, string> = {}) =>
  buildReport(user, group, reportQuery.parse({ from: today, to: today, ...params }));

const row = (doc: ReportDocument, id: string) => doc.table.rows.find((r) => r.id === id)?.cells;
const stat = (doc: ReportDocument, label: string) => doc.stats.find((s) => s.label === label)?.value;
const columnKeys = (doc: ReportDocument) => doc.table.columns.map((c) => c.key);
const subject = (...permissions: PermissionKey[]): PermissionSubject => ({ roleKey: "custom", permissions: new Set(permissions) });

const errorOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected an error");
};

/**
 * Just after the newest stock movement. Other test files run sales on a faked clock days ahead
 * (their movements carry future times), so "now" isn't always after every movement here.
 */
async function afterLastMovement() {
  const [{ last }] = await prisma.$queryRaw<{ last: Date | null }[]>`SELECT max(created_at) AS last FROM stock_transaction`;
  return new Date(Math.max(Date.now(), last?.getTime() ?? 0) + 60_000);
}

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

async function receive(supplierId: string, productId: string, quantity: string, unitCost: string) {
  const draft = await createPurchase(owner, purchaseCreateSchema.parse({ supplierId, lines: [{ productId, quantity, unitCost }], idempotencyKey: randomUUID() }));
  await receivePurchase(owner, draft.id, receivePurchaseSchema.parse({}));
}

const sell = (productId: string, quantity: string, amount: string) =>
  createSale(cashier, saleCreateSchema.parse({ lines: [{ productId, quantity }], payments: [{ paymentMethodId: cash, amount }], idempotencyKey: randomUUID() }));

async function giveBack(saleId: string, quantity: string, condition: "SELLABLE" | "DAMAGED") {
  const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId } });
  return createSalesReturn(
    cashier,
    salesReturnSchema.parse({ saleId, reason: "Not needed", idempotencyKey: randomUUID(), lines: [{ saleItemId: item.id, quantity, condition }], refund: { paymentMethodId: cash } }),
  );
}

beforeAll(async () => {
  owner = await newContext("owner");
  cashier = await newContext("cashier");
  stockManager = await newContext("stock_manager");
  cash = (await prisma.paymentMethod.findUniqueOrThrow({ where: { code: "CASH" } })).id;
  await updateSetting(owner, "tax", { enabled: false, pricesIncludeTax: true, registrationNumber: null });
  timeZone = (await getSetting("localization")).timezone;
  today = localDateString(new Date(), timeZone);

  // A worked example. Price 1,000 a unit, no tax.
  //   receive 10 @ 100            → average 100
  //   sell 4                      → cost 4 × 100 = 400
  //   receive 10 @ 200            → average (6 × 100 + 10 × 200) / 16 = 162.50
  //   sell 4                      → cost 4 × 162.50 = 650
  //   return 1 of the 2nd sale    → sellable, its cost 162.50 goes back
  //   return 1 of the 1st sale    → damaged, its cost 100 goes back (to damaged stock)
  // Net: 6 sold for 6,000; COGS 400 + 650 − 162.50 − 100 = 787.50; gross profit 5,212.50.
  const supplier = await createSupplier(owner, supplierInputSchema.parse({ name: `Parts supplier ${uniq()}` }));
  const p = await createProduct(owner, productInputSchema.parse({ name: `Report part ${uniq()}`, unit: "pcs", sellingPrice: "1000", reorderLevel: "1" }));
  part = { id: p.id, name: p.name };
  await receive(supplier.id, p.id, "10", "100");
  const first = await sell(p.id, "4", "4000");
  await receive(supplier.id, p.id, "10", "200");
  const second = await sell(p.id, "4", "4000");
  await giveBack(second.id, "1", "SELLABLE");
  await giveBack(first.id, "1", "DAMAGED");
});

describe("profit with returns and changing average cost (RPT-02 … RPT-04)", () => {
  it("costs each sale at the average when it was sold and puts back exactly that cost on return", async () => {
    const doc = await report(owner.user, "sales", { view: "products", q: part.name });
    expect(doc.table.rows).toHaveLength(1);
    expect(row(doc, part.id)).toMatchObject({
      soldQty: "8",
      returnedQty: "2",
      netQty: "6",
      netSales: "6000.00",
      revenue: "6000.00",
      cogs: "787.50",
      profit: "5212.50",
      margin: "86.9",
      share: "100.0",
    });
  });

  it("values the stock left at the new average, damaged returns at the cost they were sold at", async () => {
    const doc = await report(owner.user, "stock", { view: "valuation", q: part.name });
    expect(row(doc, part.id)).toMatchObject({ sellableQty: "13", unitCost: "162.50", sellableValue: "2112.50", damagedQty: "1", damagedValue: "100.00", totalValue: "2212.50" });
    // 20 bought for 3,000; 787.50 went out as cost of sales; the rest is still in stock.
    expect(dec(3000).minus(dec(787.5)).toFixed(2)).toBe("2212.50");
  });

  it("reports what came in and went out, and the closing quantity, per location", async () => {
    const floor = await report(owner.user, "stock", { view: "movement", q: part.name });
    expect(row(floor, part.id)).toMatchObject({ opening: "0", purchased: "20", sold: "8", customerReturns: "1", supplierReturns: "0", adjusted: "0", moved: "0", closing: "13" });
    const all = await report(owner.user, "stock", { view: "movement", q: part.name, location: "all" });
    expect(row(all, part.id)).toMatchObject({ customerReturns: "2", closing: "14" });
    expect(columnKeys(all)).not.toContain("moved");

    const damaged = await report(owner.user, "stock", { view: "damaged", q: part.name });
    expect(row(damaged, part.id)).toMatchObject({ onHand: "1", value: "100.00", returnedDamaged: "1", writtenOff: "0" });
  });

  it("purchases by product show the landed cost and its average", async () => {
    const doc = await report(owner.user, "purchases", { view: "products", q: part.name });
    expect(row(doc, part.id)).toMatchObject({ receivedQty: "20", landed: "3000.00", unitCost: "150.00", netCost: "3000.00" });
  });

  it("write-offs are a stock loss in the profit report, not part of gross profit", async () => {
    const before = await report(owner.user, "financial", { view: "profit" });
    await postAdjustment(
      owner,
      adjustmentInputSchema.parse({ type: "WRITE_OFF", reason: "Broken", idempotencyKey: randomUUID(), lines: [{ productId: part.id, quantity: "1" }] }),
    );
    const after = await report(owner.user, "financial", { view: "profit" });
    expect(dec(after.table.totals!.losses as string).minus(dec(before.table.totals!.losses as string)).toFixed(2)).toBe("-100.00");
    expect(after.table.totals!.profit).toBe(before.table.totals!.profit);
    expect(dec(after.table.totals!.afterStock as string).minus(dec(before.table.totals!.afterStock as string)).toFixed(2)).toBe("-100.00");
  });
});

describe("timezone day boundaries (RPT-05)", () => {
  it("buckets timestamps by the shop's local day, ISO week (Monday) and month", async () => {
    const at = (iso: string, grouping: "day" | "week" | "month") =>
      prisma.$queryRaw<{ bucket: string }[]>`SELECT ${localBucketSql(Prisma.sql`${new Date(iso)}::timestamptz`, grouping, "Asia/Colombo")} AS bucket`.then((r) => r[0].bucket);
    // Colombo is UTC+05:30: 18:29:59 UTC is 23:59:59 local, 18:30 UTC is the next local day.
    expect(await at("2026-12-03T18:29:59Z", "day")).toBe("2026-12-03");
    expect(await at("2026-12-03T18:30:00Z", "day")).toBe("2026-12-04");
    // Sunday 6 Dec 2026 01:00 local belongs to the week that started on Monday 30 Nov.
    expect(await at("2026-12-05T19:30:00Z", "week")).toBe("2026-11-30");
    // 1 Jan 2027 00:15 local is in January even though it is still 31 Dec in UTC.
    expect(await at("2026-12-31T18:45:00Z", "month")).toBe("2027-01-01");
  });

  it("a period covers whole local days: its sales match a direct count between the local midnights", async () => {
    const doc = await report(owner.user, "sales", { view: "summary", group: "day" });
    const { start, end } = periodBounds({ from: today, to: today }, timeZone);
    const direct = await prisma.sale.aggregate({ where: { status: "COMPLETED", soldAt: { gte: start, lt: end } }, _count: true, _sum: { grandTotal: true } });
    expect(doc.table.rows).toHaveLength(1);
    expect(row(doc, today)).toMatchObject({ period: today, sales: direct._count, gross: dec(direct._sum.grandTotal ?? 0).toFixed(2) });
  });
});

describe("report totals match the ledgers", () => {
  it("sales summary = the sales and returns tables; the profit report agrees with it", async () => {
    const { start, end } = periodBounds({ from: today, to: today }, timeZone);
    const [sales, returns] = await Promise.all([
      prisma.sale.aggregate({ where: { status: "COMPLETED", soldAt: { gte: start, lt: end } }, _sum: { grandTotal: true, taxTotal: true, costTotal: true } }),
      prisma.salesReturn.aggregate({ where: { createdAt: { gte: start, lt: end } }, _sum: { totalAmount: true, taxAmount: true, costAmount: true } }),
    ]);
    const net = dec(sales._sum.grandTotal ?? 0).minus(dec(returns._sum.totalAmount ?? 0));
    const revenue = net.minus(dec(sales._sum.taxTotal ?? 0).minus(dec(returns._sum.taxAmount ?? 0)));
    const cogs = dec(sales._sum.costTotal ?? 0).minus(dec(returns._sum.costAmount ?? 0));

    const summary = await report(owner.user, "sales", { view: "summary" });
    expect(summary.table.totals).toMatchObject({ netSales: net.toFixed(2), revenue: revenue.toFixed(2), cogs: cogs.toFixed(2), profit: revenue.minus(cogs).toFixed(2) });
    expect(stat(summary, "Net sales")).toBe(net.toFixed(2));

    const profit = await report(owner.user, "financial", { view: "profit" });
    expect(profit.table.totals).toMatchObject({ revenue: revenue.toFixed(2), cogs: cogs.toFixed(2), profit: revenue.minus(cogs).toFixed(2) });

    // The product and category views add up to the same net sales.
    const products = await report(owner.user, "sales", { view: "products" });
    const categories = await report(owner.user, "sales", { view: "categories" });
    expect(products.table.totals!.netSales).toBe(net.toFixed(2));
    expect(categories.table.totals!.netSales).toBe(net.toFixed(2));
    expect(products.table.totals!.profit).toBe(revenue.minus(cogs).toFixed(2));
  });

  it("takings by payment method = till payments + customer payments − refunds", async () => {
    const { start, end } = periodBounds({ from: today, to: today }, timeZone);
    const [[direct]] = await Promise.all([
      prisma.$queryRaw<{ till: string; account: string; refunds: string }[]>`
        SELECT (SELECT coalesce(sum(sp.amount), 0) FROM sale_payment sp JOIN sale s ON s.id = sp.sale_id
                 WHERE s.status = 'COMPLETED' AND sp.received_at >= ${start} AND sp.received_at < ${end})::text AS till,
               (SELECT coalesce(sum(amount), 0) FROM customer_payment WHERE status = 'POSTED' AND received_on = ${today}::date)::text AS account,
               (SELECT coalesce(sum(refund_amount), 0) FROM sales_return WHERE created_at >= ${start} AND created_at < ${end})::text AS refunds`,
    ]);
    const doc = await report(owner.user, "sales", { view: "payments" });
    expect(doc.table.totals).toMatchObject({ till: dec(direct.till).toFixed(2), account: dec(direct.account).toFixed(2), refunds: dec(direct.refunds).toFixed(2) });
    expect(doc.table.totals!.net).toBe(dec(direct.till).plus(dec(direct.account)).minus(dec(direct.refunds)).toFixed(2));
  });

  it("rebuilding stock from the ledger gives exactly today's levels (quantity and value of every product)", async () => {
    const [fromLevels, fromLedger] = await Promise.all([stockValuation(null), stockValuation(await afterLastMovement())]);
    expect(fromLevels.length).toBeGreaterThan(0);
    expect(new Map(fromLedger.map((r) => [r.id, r]))).toEqual(new Map(fromLevels.map((r) => [r.id, r])));

    const doc = await report(owner.user, "stock", { view: "valuation" });
    const [{ value }] = await prisma.$queryRaw<{ value: string }[]>`
      SELECT coalesce(sum(round(quantity * average_cost, 2)), 0)::text AS value FROM inventory_level WHERE quantity > 0`;
    expect(doc.table.totals!.totalValue).toBe(dec(value).toFixed(2));
  });

  it("closing quantities of the movement report equal the stock levels", async () => {
    const { main } = await getStockLocations();
    const { start } = periodBounds({ from: today, to: today }, timeZone);
    const rows = await stockMovement(start, await afterLastMovement(), [main.id]);
    expect(rows.length).toBeGreaterThan(0);
    const levels = await prisma.inventoryLevel.findMany({ where: { locationId: main.id, productId: { in: rows.map((r) => r.id) } } });
    const byProduct = new Map(levels.map((l) => [l.productId, l.quantity.toString()]));
    for (const r of rows) {
      expect(dec(r.closing).toString()).toBe(dec(byProduct.get(r.id) ?? 0).toString());
      expect(dec(r.opening).plus(dec(r.purchased)).minus(dec(r.sold)).plus(dec(r.customerReturns)).minus(dec(r.supplierReturns)).plus(dec(r.adjusted)).plus(dec(r.moved)).toString()).toBe(
        dec(r.closing).toString(),
      );
    }
  });

  it("balances: open invoices and bills equal the customer and supplier ledgers", async () => {
    const doc = await report(owner.user, "financial", { view: "balances" });
    expect(row(doc, "receivables")!.difference).toBe("0.00");
    expect(row(doc, "payables")!.difference).toBe("0.00");
    expect(stat(doc, "Accounts agree with the ledgers")).toBe("Yes");
    expect(row(doc, "receivables")!.amount).toBe((await getReceivablesSummary(owner.user)).owed);
    // The ageing buckets add up to the amount owed.
    for (const id of ["receivables", "payables"]) {
      const cells = row(doc, id)!;
      const aged = ["current", "d1_30", "d31_60", "d61_90", "d90_plus"].reduce((s, k) => s.plus(dec(cells[k] as string)), dec(0));
      expect(aged.toFixed(2)).toBe(cells.amount);
    }
    // Rows keep their built order (stock first), not alphabetical.
    expect(doc.table.rows.map((r) => r.id)).toEqual(["stock", "damaged", "receivables", "payables"]);
  });
});

describe("slow-moving stock", () => {
  it("lists stock with no sale in the window, never-sold first-stocked items included, new arrivals excluded", async () => {
    const idle = await createProduct(owner, productInputSchema.parse({ name: `Idle part ${uniq()}`, unit: "pcs", sellingPrice: "500", reorderLevel: "0" }));
    await postAdjustment(owner, adjustmentInputSchema.parse({ type: "OPENING", reason: "Opening", idempotencyKey: randomUUID(), lines: [{ productId: idle.id, quantity: "3", unitCost: "200" }] }));

    // Today both arrived or sold recently: neither is slow.
    const now = await report(owner.user, "stock", { view: "slow", q: "part" });
    expect(row(now, idle.id)).toBeUndefined();
    expect(row(now, part.id)).toBeUndefined();

    // 100 days on, with no sales: both are slow at 90 days, neither at 180.
    const later = await daysLater(100, () => report(owner.user, "stock", { view: "slow", days: "90", q: "part" }));
    expect(row(later, idle.id)).toMatchObject({ onHand: "3", value: "600.00", lastSold: null, idleDays: 100 });
    expect(later.table.rows.find((r) => r.id === idle.id)!.display).toEqual({ lastSold: "Never" });
    expect(row(later, part.id)).toMatchObject({ lastSold: today, idleDays: 100 });
    const longer = await daysLater(100, () => report(owner.user, "stock", { view: "slow", days: "180", q: "part" }));
    expect(row(longer, idle.id)).toBeUndefined();
    expect(row(longer, part.id)).toBeUndefined();
  });
});

describe("every report", () => {
  it("builds for the owner for a week, grouped by day, with totals over all rows and cells for every column", async () => {
    for (const group of REPORT_GROUPS) {
      for (const view of group.views) {
        const doc = await buildReport(owner.user, group.key, reportQuery.parse({ view: view.key, from: addDays(today, -6), to: today, group: "day" }));
        expect(doc, `${group.key}/${view.key}`).toMatchObject({ group: group.key, view: view.key, title: view.heading, currency: expect.stringMatching(/^[A-Z]{3}$/) });
        for (const r of doc.table.rows) for (const c of doc.table.columns) expect(r.cells, `${group.key}/${view.key} ${c.key}`).toHaveProperty(c.key);
        if (doc.chart) expect(doc.chart.points).toHaveLength(7);
      }
    }
  });
});

describe("access (RPT-07)", () => {
  it("needs the reports permission and the module's view permission", async () => {
    expect(await errorOf(report(cashier.user, "sales"))).toBeInstanceOf(ForbiddenError);
    // A stock manager: stock and purchase reports, not the takings or the valuation.
    expect(await errorOf(report(stockManager.user, "sales"))).toBeInstanceOf(ForbiddenError);
    expect(await errorOf(report(stockManager.user, "stock", { view: "valuation" }))).toBeInstanceOf(ForbiddenError);
    expect(await errorOf(report(stockManager.user, "financial"))).toBeInstanceOf(ForbiddenError);
    expect((await report(stockManager.user, "stock", { view: "movement" })).view).toBe("movement");
    expect((await report(stockManager.user, "purchases")).view).toBe("summary");
    // Sales by customer also needs customers.view.
    expect(await errorOf(report(subject("reports.operational", "sales.view"), "sales", { view: "customers" }))).toBeInstanceOf(ForbiddenError);
    expect(await errorOf(report(owner.user, "nonsense"))).toBeInstanceOf(NotFoundError);
  });

  it("leaves cost and profit out entirely without reports.financial", async () => {
    const operational = subject("reports.operational", "sales.view", "inventory.view");
    const products = await report(operational, "sales", { view: "products", q: part.name });
    expect(columnKeys(products)).not.toEqual(expect.arrayContaining(["cogs"]));
    expect(columnKeys(products)).not.toContain("profit");
    expect(Object.keys(row(products, part.id)!)).not.toContain("cogs");
    const summary = await report(operational, "sales", { view: "summary" });
    expect(summary.stats.map((s) => s.label)).not.toContain("Gross profit");
    const damaged = await report(operational, "stock", { view: "damaged", q: part.name });
    expect(columnKeys(damaged)).not.toContain("value");
    expect(Object.keys(row(damaged, part.id)!)).not.toContain("value");
  });

  it("an unknown view falls back to the group's first view", async () => {
    expect((await report(owner.user, "sales", { view: "nope" })).view).toBe("summary");
  });
});

describe("dashboard insights", () => {
  it("agree with the sales and payment reports for the same days, and hide profit without reports.financial", async () => {
    const insights = (await getSalesInsights(owner.user))!;
    const month = presetPeriod("this_month", today);
    const monthReport = await report(owner.user, "sales", { from: month.from, to: today });
    expect(insights.month.netSales).toBe(dec(stat(monthReport, "Net sales")!).toFixed(2));
    expect(insights.month.grossProfit).toBe(dec(stat(monthReport, "Gross profit")!).toFixed(2));

    const trendReport = await report(owner.user, "sales", { from: addDays(today, -29), to: today, group: "day" });
    expect(insights.trend.points).toHaveLength(30);
    expect(insights.trend.total).toBe(dec(stat(trendReport, "Net sales")!).toFixed(2));
    expect(insights.trend.points.at(-1)!.key).toBe(today);

    const top = insights.topProducts.find((p) => p.id === part.id);
    const products = await report(owner.user, "sales", { view: "products", from: month.from, to: today, q: part.name });
    expect(top?.net).toBe(dec(row(products, part.id)!.netSales!).toFixed(2));

    const payments = await report(owner.user, "sales", { view: "payments" });
    const takenToday = insights.takingsToday.reduce((s, t) => s.plus(dec(t.net)), dec(0));
    expect(takenToday.toFixed(2)).toBe(dec(payments.table.totals!.net!).toFixed(2));

    const operational = (await getSalesInsights(subject("reports.operational", "sales.view")))!;
    expect(operational.month.grossProfit).toBeNull();
    expect(operational.month.margin).toBeNull();
    expect(await getSalesInsights(cashier.user)).toBeNull();
  });
});
