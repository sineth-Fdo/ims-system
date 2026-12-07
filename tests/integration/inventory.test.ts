import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { classifyDbError } from "@/lib/db-errors";
import { AppError, ForbiddenError } from "@/lib/errors";
import { productInputSchema, type ProductFormValues } from "@/lib/validations/catalog";
import { adjustmentInputSchema, type AdjustmentFormValues } from "@/lib/validations/inventory";
import { createProduct, setProductArchived } from "@/services/product.service";
import { getProductStock, getStockLocations, getStockSummary, listMovements, listStockLevels } from "@/services/inventory.service";
import { getAdjustment, postAdjustment } from "@/services/stock-adjustment.service";
import { applyMovement, findLedgerMismatches, InsufficientStockError } from "@/repositories/inventory.repository";
import { dec } from "@/lib/money";
import { newContext, uniq } from "./helpers";

type Ctx = Awaited<ReturnType<typeof newContext>>;

const product = (ctx: Ctx, overrides: Partial<ProductFormValues> = {}) =>
  createProduct(
    ctx,
    productInputSchema.parse({ name: `Brake pad ${uniq()}`, unit: "pcs", sellingPrice: "2500", purchasePrice: "1500", reorderLevel: "3", ...overrides }),
  );

type Line = { productId: string; quantity: string; unitCost?: string; reason?: string };

const adjust = (ctx: Ctx, type: AdjustmentFormValues["type"], lines: Line[], extra: Partial<AdjustmentFormValues> = {}) =>
  postAdjustment(ctx, adjustmentInputSchema.parse({ type, reason: `Test ${type}`, idempotencyKey: randomUUID(), lines, ...extra }));

const errorOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected an error");
};
const codeOf = async (p: Promise<unknown>) => ((await errorOf(p)) as AppError).code;

async function levels(productId: string) {
  const { main, damaged } = await getStockLocations();
  const rows = await prisma.inventoryLevel.findMany({ where: { productId } });
  const at = (id: string) => rows.find((r) => r.locationId === id);
  return {
    main: at(main.id)?.quantity.toString() ?? "0",
    mainAvg: at(main.id)?.averageCost.toString() ?? "0",
    damaged: at(damaged.id)?.quantity.toString() ?? "0",
    damagedAvg: at(damaged.id)?.averageCost.toString() ?? "0",
  };
}

async function expectReconciled(productIds: string[]) {
  expect(await findLedgerMismatches(prisma, productIds)).toEqual([]);
}

describe("opening stock", () => {
  it("sets quantity and average cost, numbers the document, and can't be entered twice", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    const posted = await adjust(owner, "OPENING", [{ productId: p.id, quantity: "10", unitCost: "120.50" }]);
    expect(posted.adjustmentNumber).toMatch(/^ADJ-/);
    expect(await levels(p.id)).toMatchObject({ main: "10", mainAvg: "120.5" });

    const ledger = await prisma.stockTransaction.findMany({ where: { productId: p.id } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ type: "OPENING" });
    expect(ledger[0].quantityChange.toString()).toBe("10");
    expect(ledger[0].totalCost.toString()).toBe("1205");

    expect(await codeOf(adjust(owner, "OPENING", [{ productId: p.id, quantity: "5", unitCost: "100" }]))).toBe("OPENING_NOT_ALLOWED");
    await expectReconciled([p.id]);
  });

  it("only one of two simultaneous opening entries for a product succeeds", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    const results = await Promise.allSettled([
      adjust(owner, "OPENING", [{ productId: p.id, quantity: "4", unitCost: "10" }]),
      adjust(owner, "OPENING", [{ productId: p.id, quantity: "6", unitCost: "10" }]),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.stockTransaction.count({ where: { productId: p.id, type: "OPENING" } })).toBe(1);
    await expectReconciled([p.id]);
  });

  it("a cost-permitted user must enter a cost when the product has no cost history", async () => {
    const owner = await newContext("owner");
    const p = await product(owner, { purchasePrice: "" });
    expect(await codeOf(adjust(owner, "OPENING", [{ productId: p.id, quantity: "2" }]))).toBe("COST_REQUIRED");
  });
});

describe("weighted average cost", () => {
  it("averages incoming stock, and stock going out leaves at the average without changing it", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    await adjust(owner, "OPENING", [{ productId: p.id, quantity: "10", unitCost: "100" }]);
    await adjust(owner, "FOUND", [{ productId: p.id, quantity: "10", unitCost: "130" }]);
    expect(await levels(p.id)).toMatchObject({ main: "20", mainAvg: "115" });

    await adjust(owner, "MISSING", [{ productId: p.id, quantity: "5" }]);
    expect(await levels(p.id)).toMatchObject({ main: "15", mainAvg: "115" });

    // 15 × 115 + 3 × 99.99 = 2024.97 over 18 units = 112.4983 (rounded to 4 dp)
    await adjust(owner, "FOUND", [{ productId: p.id, quantity: "3", unitCost: "99.99" }]);
    expect(await levels(p.id)).toMatchObject({ main: "18", mainAvg: "112.4983" });

    const out = await prisma.stockTransaction.findFirstOrThrow({ where: { productId: p.id, type: "ADJUSTMENT_OUT" } });
    expect(out.quantityChange.toString()).toBe("-5");
    expect(out.unitCost.toString()).toBe("115");
    expect(out.totalCost.toString()).toBe("-575");
    await expectReconciled([p.id]);
  });

  it("keeps the average when stock reaches zero, and restarts it from the next receipt", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    await adjust(owner, "OPENING", [{ productId: p.id, quantity: "2", unitCost: "50" }]);
    await adjust(owner, "MISSING", [{ productId: p.id, quantity: "2" }]);
    expect(await levels(p.id)).toMatchObject({ main: "0", mainAvg: "50" });
    await adjust(owner, "FOUND", [{ productId: p.id, quantity: "1", unitCost: "80" }]);
    expect(await levels(p.id)).toMatchObject({ main: "1", mainAvg: "80" });
    await expectReconciled([p.id]);
  });
});

describe("stock counts, damage and write-offs", () => {
  it("a count posts only the difference, at the average cost", async () => {
    const owner = await newContext("owner");
    const [a, b] = [await product(owner), await product(owner)];
    await adjust(owner, "OPENING", [
      { productId: a.id, quantity: "10", unitCost: "40" },
      { productId: b.id, quantity: "4", unitCost: "25" },
    ]);
    const posted = await adjust(owner, "COUNT_CORRECTION", [
      { productId: a.id, quantity: "8" }, // 2 missing
      { productId: b.id, quantity: "4" }, // matches: nothing posted
    ]);
    expect(await levels(a.id)).toMatchObject({ main: "8", mainAvg: "40" });
    const detail = await getAdjustment(owner.user, posted.id);
    expect(detail.items).toHaveLength(1);
    expect(detail.items[0]).toMatchObject({ productId: a.id });
    expect(detail.items[0].quantityChange.toString()).toBe("-2");
    expect(detail.items[0].quantityBefore.toString()).toBe("10");
    expect(detail.items[0].countedQuantity?.toString()).toBe("8");

    await adjust(owner, "COUNT_CORRECTION", [{ productId: a.id, quantity: "11" }]); // 3 more than recorded
    expect(await levels(a.id)).toMatchObject({ main: "11", mainAvg: "40" });

    expect(await codeOf(adjust(owner, "COUNT_CORRECTION", [{ productId: b.id, quantity: "4" }]))).toBe("NO_CHANGE");
    await expectReconciled([a.id, b.id]);
  });

  it("damage moves stock to the damaged location at the same cost; a write-off removes it from there", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    await adjust(owner, "OPENING", [{ productId: p.id, quantity: "10", unitCost: "60" }]);
    await adjust(owner, "DAMAGE", [{ productId: p.id, quantity: "3" }]);
    expect(await levels(p.id)).toMatchObject({ main: "7", mainAvg: "60", damaged: "3", damagedAvg: "60" });

    const ledger = await prisma.stockTransaction.findMany({ where: { productId: p.id }, orderBy: { id: "asc" } });
    expect(ledger.map((t) => [t.type, t.quantityChange.toString()])).toEqual([
      ["OPENING", "10"],
      ["DAMAGE_OUT", "-3"],
      ["DAMAGE_IN", "3"],
    ]);

    expect(await codeOf(adjust(owner, "WRITE_OFF", [{ productId: p.id, quantity: "4" }]))).toBe("INSUFFICIENT_STOCK");
    await adjust(owner, "WRITE_OFF", [{ productId: p.id, quantity: "2" }]);
    expect(await levels(p.id)).toMatchObject({ main: "7", damaged: "1" });
    await expectReconciled([p.id]);
  });
});

describe("stock can never go negative", () => {
  it("rejects taking more than is on hand, against the form row, and writes nothing", async () => {
    const owner = await newContext("owner");
    const [a, b] = [await product(owner), await product(owner)];
    await adjust(owner, "OPENING", [
      { productId: a.id, quantity: "5", unitCost: "10" },
      { productId: b.id, quantity: "1", unitCost: "10" },
    ]);
    const before = await prisma.stockAdjustment.count();
    const error = (await errorOf(
      adjust(owner, "MISSING", [
        { productId: a.id, quantity: "2" },
        { productId: b.id, quantity: "3" },
      ]),
    )) as AppError;
    expect(error.code).toBe("INSUFFICIENT_STOCK");
    expect(error.details?.fieldErrors).toHaveProperty(["lines.1.quantity"]);
    expect(await prisma.stockAdjustment.count()).toBe(before);
    expect(await levels(a.id)).toMatchObject({ main: "5" }); // the valid first line was rolled back too
    await expectReconciled([a.id, b.id]);
  });

  it("N parallel requests for the last units: exactly the available number succeed", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    await adjust(owner, "OPENING", [{ productId: p.id, quantity: "5", unitCost: "10" }]);
    const attempts = 12;
    const results = await Promise.allSettled(
      Array.from({ length: attempts }, () => adjust(owner, "MISSING", [{ productId: p.id, quantity: "1" }])),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toBe(5);
    expect(rejected.map((r) => (r.reason as AppError).code)).toEqual(Array(attempts - 5).fill("INSUFFICIENT_STOCK"));
    expect(await levels(p.id)).toMatchObject({ main: "0" });
    await expectReconciled([p.id]);
  });

  it("the repository's conditional decrement holds even without the service's checks", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    const posted = await adjust(owner, "OPENING", [{ productId: p.id, quantity: "3", unitCost: "10" }]);
    const item = await prisma.stockAdjustmentItem.findFirstOrThrow({ where: { adjustmentId: posted.id } });
    const { main } = await getStockLocations();
    const take = () =>
      prisma.$transaction((tx) =>
        applyMovement(tx, {
          productId: p.id,
          locationId: main.id,
          type: "ADJUSTMENT_OUT",
          quantity: dec(1),
          source: { stockAdjustmentItemId: item.id },
          createdById: owner.user.id,
        }),
      );
    const results = await Promise.allSettled(Array.from({ length: 8 }, take));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason instanceof InsufficientStockError)).toBe(true);
    await expectReconciled([p.id]);
  });

  it("the database CHECK rejects a negative level written directly", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    await adjust(owner, "OPENING", [{ productId: p.id, quantity: "1", unitCost: "10" }]);
    const error = await errorOf(prisma.$executeRaw`UPDATE inventory_level SET quantity = -1 WHERE product_id = ${p.id}::uuid`);
    expect(classifyDbError(error)).toBe("negative_stock");
  });
});

describe("history is append-only", () => {
  it("ledger rows and posted adjustments can't be updated or deleted", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    const posted = await adjust(owner, "OPENING", [{ productId: p.id, quantity: "1", unitCost: "10" }]);
    const row = await prisma.stockTransaction.findFirstOrThrow({ where: { productId: p.id } });
    await expect(prisma.stockTransaction.update({ where: { id: row.id }, data: { reason: "x" } })).rejects.toThrow(/append-only/);
    await expect(prisma.stockTransaction.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
    await expect(prisma.stockAdjustment.update({ where: { id: posted.id }, data: { reason: "x" } })).rejects.toThrow(/append-only/);
    await expect(prisma.stockAdjustmentItem.deleteMany({ where: { adjustmentId: posted.id } })).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRawUnsafe("TRUNCATE stock_transaction CASCADE")).rejects.toThrow(/append-only/);
  });
});

describe("rules and permissions", () => {
  it("a repeated submit with the same key returns the first adjustment instead of posting twice", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    const body = adjustmentInputSchema.parse({
      type: "OPENING",
      reason: "Initial stock",
      idempotencyKey: randomUUID(),
      lines: [{ productId: p.id, quantity: "2", unitCost: "10" }],
    });
    const [first, second] = await Promise.all([postAdjustment(owner, body), postAdjustment(owner, body)]);
    expect(first.id).toBe(second.id);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
    expect(await levels(p.id)).toMatchObject({ main: "2" });
  });

  it("whole-unit products reject fractions; fractional products accept them", async () => {
    const owner = await newContext("owner");
    const pcs = await product(owner);
    const oil = await product(owner, { unit: "L", allowFractionalQty: true });
    expect(await codeOf(adjust(owner, "OPENING", [{ productId: pcs.id, quantity: "1.5", unitCost: "10" }]))).toBe("WHOLE_UNITS_ONLY");
    await adjust(owner, "OPENING", [{ productId: oil.id, quantity: "2.25", unitCost: "1800" }]);
    expect(await levels(oil.id)).toMatchObject({ main: "2.25" });
  });

  it("cashiers can't adjust stock, and see quantities without costs", async () => {
    const owner = await newContext("owner");
    const cashier = await newContext("cashier");
    const p = await product(owner);
    await adjust(owner, "OPENING", [{ productId: p.id, quantity: "4", unitCost: "75" }]);
    await expect(adjust(cashier, "MISSING", [{ productId: p.id, quantity: "1" }])).rejects.toBeInstanceOf(ForbiddenError);

    const list = await listStockLevels(cashier.user, { page: 1, pageSize: 20, q: p.sku });
    expect(list.rows[0]).toMatchObject({ mainQuantity: "4", mainAverageCost: null, mainValue: null });
    const card = await listMovements(cashier.user, { page: 1, pageSize: 20, productId: p.id });
    expect(card.rows[0]).toMatchObject({ unitCost: null, totalCost: null });
    expect((await getProductStock(cashier.user, p.id)).levels[0]).toMatchObject({ quantity: "4", averageCost: null });
    expect((await getStockSummary(cashier.user)).sellableValue).toBeNull();
  });

  it("a stock manager (no cost permission) can't set costs: stock comes in at the known cost", async () => {
    const owner = await newContext("owner");
    const stock = await newContext("stock_manager");
    const p = await product(owner, { purchasePrice: "1500" });
    await adjust(stock, "OPENING", [{ productId: p.id, quantity: "2", unitCost: "1" }]); // the typed cost is ignored
    expect(await levels(p.id)).toMatchObject({ main: "2", mainAvg: "1500" });
  });

  it("a product with stock can't be archived; an archived product can't be adjusted", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    await adjust(owner, "OPENING", [{ productId: p.id, quantity: "1", unitCost: "10" }]);
    expect(await codeOf(setProductArchived(owner, p.id, true))).toBe("STOCK_ON_HAND");
    await adjust(owner, "MISSING", [{ productId: p.id, quantity: "1" }]);
    await setProductArchived(owner, p.id, true);
    expect(await codeOf(adjust(owner, "FOUND", [{ productId: p.id, quantity: "1", unitCost: "10" }]))).toBe("PRODUCT_ARCHIVED");
  });

  it("records an audit entry for each posted adjustment", async () => {
    const owner = await newContext("owner");
    const p = await product(owner);
    const posted = await adjust(owner, "OPENING", [{ productId: p.id, quantity: "1", unitCost: "10" }]);
    expect(await prisma.auditLog.count({ where: { action: "inventory.adjustment_posted", entityId: posted.id } })).toBe(1);
  });
});

describe("stock lists", () => {
  it("filters low and out-of-stock products by the sellable quantity and reorder level", async () => {
    const owner = await newContext("owner");
    const tag = uniq();
    const out = await product(owner, { name: `Wiper ${tag} out`, reorderLevel: "2" });
    const low = await product(owner, { name: `Wiper ${tag} low`, reorderLevel: "2" });
    const ok = await product(owner, { name: `Wiper ${tag} ok`, reorderLevel: "2" });
    await adjust(owner, "OPENING", [
      { productId: low.id, quantity: "2", unitCost: "10" },
      { productId: ok.id, quantity: "9", unitCost: "10" },
    ]);
    await adjust(owner, "DAMAGE", [{ productId: ok.id, quantity: "1" }]);
    const names = async (stock?: "low" | "out" | "in_stock" | "damaged") =>
      (await listStockLevels(owner.user, { page: 1, pageSize: 20, q: `Wiper ${tag}`, stock })).rows.map((r) => r.id);
    expect(await names("out")).toEqual([out.id]);
    expect(await names("low")).toEqual([low.id]);
    expect((await names("in_stock")).sort()).toEqual([low.id, ok.id].sort());
    expect(await names("damaged")).toEqual([ok.id]);
    const all = await listStockLevels(owner.user, { page: 1, pageSize: 20, q: `Wiper ${tag}`, sort: "qty_desc" });
    expect(all.rows.map((r) => [r.id, r.stockStatus, r.mainValue])).toEqual([
      [ok.id, "ok", "80.00"],
      [low.id, "low", "20.00"],
      [out.id, "out", "0.00"],
    ]);
  });
});
