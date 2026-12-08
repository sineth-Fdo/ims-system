import "server-only";
import { prisma, type TxClient } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { AppError, BusinessRuleError, fieldConflict, NotFoundError } from "@/lib/errors";
import { can, requirePermission, type PermissionSubject } from "@/lib/permissions";
import { normalizePartNumber, searchTokens } from "@/lib/catalog/normalize";
import type { PartNumberInput, ProductInput, ProductListQuery } from "@/lib/validations/catalog";
import { diffChanges, recordAudit } from "./audit.service";
import { generateSku } from "./code.service";

/**
 * Products (docs/DATABASE_DESIGN.md §3.3, BUSINESS_RULES STK-01/09/10).
 *   * Editing a product never changes stock: there is no stock column here.
 *   * Products are archived, never deleted, because sales and purchases will refer to them.
 *   * Archived products are read-only until restored.
 *   * The purchase price is shown and changed only by users with products.view_cost.
 *   * Part numbers: the same number twice for one brand is blocked; the same number on another
 *     brand (genuine vs aftermarket) needs the user to confirm a warning.
 */

const listSelect = {
  id: true,
  sku: true,
  name: true,
  unit: true,
  manufacturerPartNumber: true,
  sellingPrice: true,
  purchasePrice: true,
  status: true,
  archivedAt: true,
  updatedAt: true,
  brand: { select: { id: true, name: true } },
  category: { select: { id: true, name: true, parent: { select: { name: true } } } },
  images: { select: { thumbPath: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 1 },
} satisfies Prisma.ProductSelect;

type ListRow = Prisma.ProductGetPayload<{ select: typeof listSelect }>;

/** Remove the purchase price for users who may not see costs. Applied to everything this service returns. */
function hideCost<T extends { purchasePrice: unknown }>(user: PermissionSubject, row: T): T {
  return can(user, "products.view_cost") ? row : { ...row, purchasePrice: null };
}

/**
 * Search: every word must match the name, SKU, brand, main part number or a cross-reference
 * number. Part-number matching ignores dashes and spaces, so "90915yzze1" finds "90915-YZZE1".
 */
export function productSearchWhere(q: string | undefined): Prisma.ProductWhereInput[] {
  return searchTokens(q).map((token) => {
    const partNo = normalizePartNumber(token);
    const or: Prisma.ProductWhereInput[] = [
      { name: { contains: token, mode: "insensitive" } },
      { sku: { contains: token.toUpperCase() } },
      { brand: { name: { contains: token, mode: "insensitive" } } },
    ];
    if (partNo) {
      or.push({ mpnNormalized: { contains: partNo } }, { partNumbers: { some: { normalized: { contains: partNo } } } });
    }
    return { OR: or };
  });
}

function statusWhere(status: ProductListQuery["status"]): Prisma.ProductWhereInput {
  switch (status) {
    case "active":
      return { status: "ACTIVE", archivedAt: null };
    case "inactive":
      return { status: "INACTIVE", archivedAt: null };
    case "archived":
      return { archivedAt: { not: null } };
    case "all":
      return {};
    default:
      return { archivedAt: null };
  }
}

function orderBy(sort: ProductListQuery["sort"]): Prisma.ProductOrderByWithRelationInput[] {
  switch (sort) {
    case "sku":
      return [{ sku: "asc" }];
    case "price_asc":
      return [{ sellingPrice: "asc" }, { name: "asc" }];
    case "price_desc":
      return [{ sellingPrice: "desc" }, { name: "asc" }];
    case "updated":
      return [{ updatedAt: "desc" }];
    default:
      return [{ name: "asc" }, { sku: "asc" }];
  }
}

export async function listProducts(user: PermissionSubject, query: ProductListQuery) {
  requirePermission(user, "products.view");
  const and: Prisma.ProductWhereInput[] = [statusWhere(query.status), ...productSearchWhere(query.q)];
  if (query.brandId) and.push({ brandId: query.brandId });
  if (query.categoryId) {
    // A top-level category includes the products in its subcategories.
    const children = await prisma.category.findMany({ where: { parentId: query.categoryId }, select: { id: true } });
    and.push({ categoryId: { in: [query.categoryId, ...children.map((c) => c.id)] } });
  }
  const where: Prisma.ProductWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.product.findMany({
      where,
      select: listSelect,
      orderBy: [...orderBy(query.sort), { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.product.count({ where }),
  ]);
  return { rows: rows.map((r) => hideCost(user, r)), total, page: query.page, pageSize: query.pageSize };
}
export type ProductListRow = ListRow;

const detailInclude = {
  brand: { select: { id: true, name: true, isActive: true } },
  category: { select: { id: true, name: true, isActive: true, parent: { select: { id: true, name: true } } } },
  createdBy: { select: { fullName: true } },
  partNumbers: { orderBy: [{ type: "asc" }, { createdAt: "asc" }] },
  images: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
  fitments: {
    orderBy: { createdAt: "asc" },
    include: {
      vehicle: {
        include: { model: { select: { name: true, make: { select: { name: true } } } }, engine: { select: { code: true } } },
      },
    },
  },
} satisfies Prisma.ProductInclude;

export type ProductDetail = Prisma.ProductGetPayload<{ include: typeof detailInclude }>;

export async function getProduct(user: PermissionSubject, id: string): Promise<ProductDetail> {
  requirePermission(user, "products.view");
  const product = await prisma.product.findUnique({ where: { id }, include: detailInclude });
  if (!product) throw new NotFoundError("Product");
  return hideCost(user, product);
}

// ── Create / update ────────────────────────────────────────────────────────────

async function assertRefsUsable(
  tx: TxClient,
  input: ProductInput,
  current?: { categoryId: string | null; brandId: string | null; taxRateId: string | null },
) {
  // Deactivated categories/brands can't be newly chosen, but a product may keep the one it already has.
  if (input.categoryId && input.categoryId !== current?.categoryId) {
    const category = await tx.category.findUnique({ where: { id: input.categoryId }, select: { isActive: true } });
    if (!category) throw fieldConflict("categoryId", "This category no longer exists.");
    if (!category.isActive) throw fieldConflict("categoryId", "This category is inactive.");
  }
  if (input.brandId && input.brandId !== current?.brandId) {
    const brand = await tx.brand.findUnique({ where: { id: input.brandId }, select: { isActive: true } });
    if (!brand) throw fieldConflict("brandId", "This brand no longer exists.");
    if (!brand.isActive) throw fieldConflict("brandId", "This brand is inactive.");
  }
  if (input.taxRateId && input.taxRateId !== current?.taxRateId) {
    const rate = await tx.taxRate.findUnique({ where: { id: input.taxRateId }, select: { isActive: true } });
    if (!rate) throw fieldConflict("taxRateId", "This tax rate no longer exists.");
    if (!rate.isActive) throw fieldConflict("taxRateId", "This tax rate is inactive.");
  }
}

async function assertSkuFree(tx: TxClient, sku: string, selfId?: string) {
  const clash = await tx.product.findUnique({ where: { sku }, select: { id: true, name: true } });
  if (clash && clash.id !== selfId) throw fieldConflict("sku", `SKU ${sku} is already used by "${clash.name}".`);
}

/**
 * Same brand + same part number = duplicate (blocked). Same part number on other products
 * = a warning the user must confirm (it is normal for genuine and aftermarket parts).
 */
async function checkPartNumber(tx: TxClient, mpnNormalized: string | null, brandId: string | null, confirmed: boolean, selfId?: string) {
  if (!mpnNormalized) return;
  const matches = await tx.product.findMany({
    where: { mpnNormalized, ...(selfId ? { id: { not: selfId } } : {}) },
    select: { id: true, sku: true, name: true, brandId: true, brand: { select: { name: true } } },
    take: 10,
  });
  const sameBrand = brandId ? matches.find((m) => m.brandId === brandId) : undefined;
  if (sameBrand) {
    throw fieldConflict(
      "manufacturerPartNumber",
      `${sameBrand.brand?.name ?? "This brand"} already has this part number on ${sameBrand.sku} "${sameBrand.name}".`,
    );
  }
  if (matches.length && !confirmed) {
    throw new AppError(409, "PART_NUMBER_EXISTS", "Other products already use this part number.", {
      matches: matches.map((m) => ({ id: m.id, sku: m.sku, name: m.name, brand: m.brand?.name ?? null })),
    });
  }
}

function productData(input: ProductInput) {
  return {
    name: input.name,
    description: input.description,
    categoryId: input.categoryId,
    brandId: input.brandId,
    manufacturerPartNumber: input.manufacturerPartNumber,
    mpnNormalized: input.manufacturerPartNumber ? normalizePartNumber(input.manufacturerPartNumber) : null,
    unit: input.unit,
    allowFractionalQty: input.allowFractionalQty,
    sellingPrice: input.sellingPrice,
    reorderLevel: input.reorderLevel,
    status: input.status,
    taxRateId: input.taxRateId,
  };
}

export async function createProduct(ctx: ServiceContext, input: ProductInput) {
  requirePermission(ctx.user, "products.manage");
  const product = await prisma.$transaction(async (tx) => {
    await assertRefsUsable(tx, input);
    const data = productData(input);
    await checkPartNumber(tx, data.mpnNormalized, data.brandId, input.confirmDuplicatePartNumber);
    const sku = input.sku ?? (await generateSku(tx));
    await assertSkuFree(tx, sku);
    const created = await tx.product.create({
      data: {
        ...data,
        sku,
        purchasePrice: can(ctx.user, "products.view_cost") ? input.purchasePrice : null,
        createdById: ctx.user.id,
      },
    });
    await recordAudit(tx, ctx, {
      action: "product.created",
      entityType: "Product",
      entityId: created.id,
      changes: {
        sku: created.sku,
        name: created.name,
        sellingPrice: created.sellingPrice.toString(),
        purchasePrice: created.purchasePrice?.toString() ?? null,
      },
    });
    return created;
  });
  return hideCost(ctx.user, product);
}

export async function updateProduct(ctx: ServiceContext, id: string, input: ProductInput) {
  requirePermission(ctx.user, "products.manage");
  const product = await prisma.$transaction(async (tx) => {
    const before = await tx.product.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Product");
    if (before.archivedAt) throw new BusinessRuleError("PRODUCT_ARCHIVED", "Restore this product before editing it.");
    await assertRefsUsable(tx, input, before);
    const data = productData(input);
    await checkPartNumber(
      tx,
      // Only warn when the number or brand actually changes; an unchanged number was accepted before.
      data.mpnNormalized !== before.mpnNormalized || data.brandId !== before.brandId ? data.mpnNormalized : null,
      data.brandId,
      input.confirmDuplicatePartNumber,
      id,
    );
    const sku = input.sku ?? before.sku; // a cleared SKU field keeps the current SKU
    await assertSkuFree(tx, sku, id);
    const updated = await tx.product.update({
      where: { id },
      data: {
        ...data,
        sku,
        // Users who can't see the cost can't change it either: their form doesn't show it.
        ...(can(ctx.user, "products.view_cost") ? { purchasePrice: input.purchasePrice } : {}),
      },
    });
    const changes = diffChanges(before, updated);
    await recordAudit(tx, ctx, {
      action: "sellingPrice" in changes || "purchasePrice" in changes ? "product.price_changed" : "product.updated",
      entityType: "Product",
      entityId: id,
      changes,
    });
    return updated;
  });
  return hideCost(ctx.user, product);
}

export async function setProductArchived(ctx: ServiceContext, id: string, archived: boolean) {
  requirePermission(ctx.user, "products.manage");
  return prisma.$transaction(async (tx) => {
    // Lock the row: a stock adjustment in progress (which holds a share lock on the product)
    // finishes first, so the stock check below sees its result.
    await tx.$queryRaw`SELECT id FROM product WHERE id = ${id}::uuid FOR UPDATE`;
    const before = await tx.product.findUnique({ where: { id }, select: { archivedAt: true, sku: true } });
    if (!before) throw new NotFoundError("Product");
    if (!!before.archivedAt === archived) return { id, archivedAt: before.archivedAt };
    if (archived) {
      // Archived products are hidden from stock lists, so they must not hold stock (STK-11).
      const held = await tx.inventoryLevel.findFirst({ where: { productId: id, quantity: { gt: 0 } }, select: { quantity: true } });
      if (held) {
        throw new BusinessRuleError(
          "STOCK_ON_HAND",
          "This product still has stock. Sell, write off or adjust the stock to zero before archiving it, or mark it inactive instead.",
        );
      }
    }
    const updated = await tx.product.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
      select: { id: true, archivedAt: true },
    });
    await recordAudit(tx, ctx, {
      action: archived ? "product.archived" : "product.restored",
      entityType: "Product",
      entityId: id,
      changes: { sku: before.sku },
    });
    return updated;
  });
}

// ── Cross-reference part numbers ───────────────────────────────────────────────

/** Loads a product that may be changed (exists and is not archived). Shared by the image and fitment services. */
export async function loadEditableProduct(tx: TxClient, id: string) {
  const product = await tx.product.findUnique({ where: { id }, select: { id: true, archivedAt: true, mpnNormalized: true } });
  if (!product) throw new NotFoundError("Product");
  if (product.archivedAt) throw new BusinessRuleError("PRODUCT_ARCHIVED", "Restore this product before editing it.");
  return product;
}

export async function addPartNumber(ctx: ServiceContext, productId: string, input: PartNumberInput) {
  requirePermission(ctx.user, "products.manage");
  return prisma.$transaction(async (tx) => {
    const product = await loadEditableProduct(tx, productId);
    const normalized = normalizePartNumber(input.partNumber);
    if (normalized === product.mpnNormalized) {
      throw fieldConflict("partNumber", "This is already the product's main part number.");
    }
    const existing = await tx.productPartNumber.findUnique({ where: { productId_normalized: { productId, normalized } } });
    if (existing) throw fieldConflict("partNumber", `This product already lists ${existing.partNumber}.`);
    const created = await tx.productPartNumber.create({
      data: { productId, partNumber: input.partNumber, normalized, type: input.type, source: input.source },
    });
    await recordAudit(tx, ctx, {
      action: "product.part_number_added",
      entityType: "Product",
      entityId: productId,
      changes: { partNumber: created.partNumber, type: created.type },
    });
    return created;
  });
}

export async function removePartNumber(ctx: ServiceContext, productId: string, partNumberId: string) {
  requirePermission(ctx.user, "products.manage");
  await prisma.$transaction(async (tx) => {
    await loadEditableProduct(tx, productId);
    const row = await tx.productPartNumber.findFirst({ where: { id: partNumberId, productId } });
    if (!row) throw new NotFoundError("Part number");
    await tx.productPartNumber.delete({ where: { id: row.id } });
    await recordAudit(tx, ctx, {
      action: "product.part_number_removed",
      entityType: "Product",
      entityId: productId,
      changes: { partNumber: row.partNumber, type: row.type },
    });
  });
}
