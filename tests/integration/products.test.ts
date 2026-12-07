import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError, BusinessRuleError, ForbiddenError } from "@/lib/errors";
import { productInputSchema, type ProductFormValues } from "@/lib/validations/catalog";
import { createBrand } from "@/services/brand.service";
import { createCategory, deleteCategory, updateCategory } from "@/services/category.service";
import {
  addPartNumber,
  createProduct,
  getProduct,
  listProducts,
  setProductArchived,
  updateProduct,
} from "@/services/product.service";
import { newContext, uniq } from "./helpers";

const input = (overrides: Partial<ProductFormValues> = {}) =>
  productInputSchema.parse({
    sku: "",
    name: `Oil filter ${uniq()}`,
    unit: "pcs",
    sellingPrice: "1250.00",
    purchasePrice: "900",
    reorderLevel: "5",
    ...overrides,
  });

const errorCode = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
  return "no error";
};

const listQuery = (q: string) => ({ page: 1, pageSize: 50, q });

describe("products: SKU", () => {
  it("generates a SKU when none is typed, and stores typed SKUs in upper case", async () => {
    const owner = await newContext("owner");
    const generated = await createProduct(owner, input());
    expect(generated.sku).toMatch(/^P-\d{6}$/);
    const typed = await createProduct(owner, input({ sku: `oil-${uniq()}` }));
    expect(typed.sku).toBe(typed.sku.toUpperCase());
  });

  it("rejects a duplicate SKU with a message on the SKU field", async () => {
    const owner = await newContext("owner");
    const sku = `DUP-${uniq()}`.toUpperCase();
    await createProduct(owner, input({ sku }));
    const error = await createProduct(owner, input({ sku: sku.toLowerCase() })).catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.status).toBe(409);
    expect(error.details.fieldErrors.sku[0]).toContain(sku);
  });

  it("skips generated SKUs that staff already typed by hand", async () => {
    const owner = await newContext("owner");
    const next = await prisma.documentSequence.findUnique({ where: { key_period: { key: "product_sku", period: "ALL" } } });
    const taken = `P-${String(next?.nextValue ?? 1).padStart(6, "0")}`;
    await createProduct(owner, input({ sku: taken }));
    const generated = await createProduct(owner, input());
    expect(generated.sku).not.toBe(taken);
  });
});

describe("products: part numbers", () => {
  it("blocks the same part number twice for one brand, but only warns across brands", async () => {
    const owner = await newContext("owner");
    const toyota = await createBrand(owner, { name: `Toyota ${uniq()}`, isActive: true });
    const denso = await createBrand(owner, { name: `Denso ${uniq()}`, isActive: true });
    const mpn = `90915-${uniq()}`;
    await createProduct(owner, input({ brandId: toyota.id, manufacturerPartNumber: mpn }));

    // Same brand, number typed differently: still the same part number.
    expect(await errorCode(createProduct(owner, input({ brandId: toyota.id, manufacturerPartNumber: mpn.replace("-", " ").toLowerCase() })))).toBe(
      "DUPLICATE",
    );
    // Other brand: a warning until the user confirms.
    const warning = await createProduct(owner, input({ brandId: denso.id, manufacturerPartNumber: mpn })).catch((e) => e);
    expect(warning.code).toBe("PART_NUMBER_EXISTS");
    expect(warning.details.matches).toHaveLength(1);
    const accepted = await createProduct(owner, input({ brandId: denso.id, manufacturerPartNumber: mpn, confirmDuplicatePartNumber: true }));
    expect(accepted.mpnNormalized).toBe(mpn.replace("-", "").toUpperCase());
  });

  it("finds a product by any cross-reference number, ignoring dashes, spaces and case", async () => {
    const owner = await newContext("owner");
    const product = await createProduct(owner, input());
    const oem = `${uniq()}-OEM9`;
    await addPartNumber(owner, product.id, { partNumber: oem, type: "OEM", source: "Toyota" });
    const typedDifferently = oem.replace("-", " ").toLowerCase();
    const result = await listProducts(owner.user, listQuery(typedDifferently));
    expect(result.rows.map((r) => r.id)).toContain(product.id);
  });

  it("does not list the same cross-reference number twice on one product", async () => {
    const owner = await newContext("owner");
    const product = await createProduct(owner, input({ manufacturerPartNumber: `MAIN-${uniq()}` }));
    expect(await errorCode(addPartNumber(owner, product.id, { partNumber: product.manufacturerPartNumber!, type: "OEM", source: null }))).toBe(
      "DUPLICATE",
    );
    await addPartNumber(owner, product.id, { partNumber: "ALT-1", type: "ALTERNATE", source: null });
    expect(await errorCode(addPartNumber(owner, product.id, { partNumber: "alt1", type: "OEM", source: null }))).toBe("DUPLICATE");
  });
});

describe("products: search", () => {
  it("matches every typed word, so a partly typed name still finds the product", async () => {
    const owner = await newContext("owner");
    const tag = uniq();
    const pad = await createProduct(owner, input({ name: `Brake Pad Set ${tag}` }));
    await createProduct(owner, input({ name: `Brake Shoe ${tag}` }));
    const result = await listProducts(owner.user, listQuery(`brak pad ${tag}`));
    expect(result.rows.map((r) => r.id)).toEqual([pad.id]);
  });
});

describe("products: costs and permissions", () => {
  it("hides the purchase price from users without products.view_cost and ignores it in their edits", async () => {
    const owner = await newContext("owner");
    const stockManager = await newContext("stock_manager"); // products.manage but not view_cost
    const product = await createProduct(owner, input({ purchasePrice: "800.00" }));

    expect((await getProduct(stockManager.user, product.id)).purchasePrice).toBeNull();
    await updateProduct(stockManager, product.id, input({ sku: product.sku, name: product.name, purchasePrice: "1" }));
    const stored = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(stored.purchasePrice?.toString()).toBe("800");

    const created = await createProduct(stockManager, input({ purchasePrice: "500" }));
    expect((await prisma.product.findUniqueOrThrow({ where: { id: created.id } })).purchasePrice).toBeNull();
  });

  it("a cashier can view products but not create them", async () => {
    const cashier = await newContext("cashier");
    await expect(listProducts(cashier.user, { page: 1, pageSize: 5 })).resolves.toBeTruthy();
    await expect(createProduct(cashier, input())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects fractional reorder levels for products sold in whole units", () => {
    expect(productInputSchema.safeParse({ ...input(), reorderLevel: "2.5", allowFractionalQty: false }).success).toBe(false);
    expect(productInputSchema.safeParse({ ...input(), reorderLevel: "2.5", allowFractionalQty: true }).success).toBe(true);
  });
});

describe("products: archive", () => {
  it("archives instead of deleting; archived products are hidden, read-only, and can be restored", async () => {
    const owner = await newContext("owner");
    const tag = uniq();
    const product = await createProduct(owner, input({ name: `Archive me ${tag}` }));
    await setProductArchived(owner, product.id, true);

    expect((await listProducts(owner.user, listQuery(tag))).rows).toHaveLength(0);
    expect((await listProducts(owner.user, { ...listQuery(tag), status: "archived" })).rows).toHaveLength(1);
    await expect(updateProduct(owner, product.id, input({ sku: product.sku }))).rejects.toBeInstanceOf(BusinessRuleError);

    await setProductArchived(owner, product.id, false);
    expect((await listProducts(owner.user, listQuery(tag))).rows).toHaveLength(1);
  });
});

describe("categories", () => {
  it("allows two levels only and unique names under one parent", async () => {
    const owner = await newContext("owner");
    const engine = await createCategory(owner, { name: `Engine ${uniq()}`, parentId: null, description: null, sortOrder: 0, isActive: true });
    const filters = await createCategory(owner, { name: "Filters", parentId: engine.id, description: null, sortOrder: 0, isActive: true });
    expect(filters.slug).toBe(`${engine.slug}/filters`);

    expect(await errorCode(createCategory(owner, { name: " filters ", parentId: engine.id, description: null, sortOrder: 0, isActive: true }))).toBe(
      "DUPLICATE",
    );
    expect(await errorCode(createCategory(owner, { name: "Oil filters", parentId: filters.id, description: null, sortOrder: 0, isActive: true }))).toBe(
      "CATEGORY_DEPTH",
    );

    // Renaming the parent updates the children's slugs.
    const renamed = await updateCategory(owner, engine.id, { name: `Motor ${uniq()}`, parentId: null, description: null, sortOrder: 0, isActive: true });
    expect((await prisma.category.findUniqueOrThrow({ where: { id: filters.id } })).slug).toBe(`${renamed.slug}/filters`);
  });

  it("can't delete a category that has products or subcategories", async () => {
    const owner = await newContext("owner");
    const cat = await createCategory(owner, { name: `Lights ${uniq()}`, parentId: null, description: null, sortOrder: 0, isActive: true });
    await createProduct(owner, input({ categoryId: cat.id }));
    expect(await errorCode(deleteCategory(owner, cat.id))).toBe("IN_USE");
  });

  it("filtering by a top-level category includes its subcategories", async () => {
    const owner = await newContext("owner");
    const root = await createCategory(owner, { name: `Electrical ${uniq()}`, parentId: null, description: null, sortOrder: 0, isActive: true });
    const child = await createCategory(owner, { name: "Bulbs", parentId: root.id, description: null, sortOrder: 0, isActive: true });
    const product = await createProduct(owner, input({ categoryId: child.id }));
    const result = await listProducts(owner.user, { page: 1, pageSize: 50, categoryId: root.id });
    expect(result.rows.map((r) => r.id)).toEqual([product.id]);
  });
});
