import "server-only";
import { prisma, type TxClient } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError, fieldConflict, NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { categorySlug, slugPart } from "@/lib/catalog/normalize";
import type { CategoryInput } from "@/lib/validations/catalog";
import { diffChanges, recordAudit } from "./audit.service";

/**
 * Categories form a two-level tree: category → subcategory. Rules:
 *   * a subcategory's parent must be a top-level category
 *   * a category that has subcategories cannot itself be moved under another category
 *   * names are unique under the same parent (enforced by the unique slug, case-insensitive)
 *   * a category in use (subcategories or products) cannot be deleted, only deactivated
 */

export type CategoryRow = {
  id: string;
  parentId: string | null;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
};

export async function listCategories(user: PermissionSubject): Promise<CategoryRow[]> {
  requirePermission(user, "products.view");
  const rows = await prisma.category.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true,
      parentId: true,
      name: true,
      description: true,
      sortOrder: true,
      isActive: true,
      _count: { select: { products: true } },
    },
  });
  return rows.map(({ _count, ...r }) => ({ ...r, productCount: _count.products }));
}

/**
 * Choices for the product form and filters, in tree order: each active top-level category
 * followed by its active subcategories ("Engine › Filters"). `includeId` keeps the product's
 * current category in the list even if it was deactivated later.
 */
export async function listCategoryOptions(user: PermissionSubject, includeId?: string | null) {
  requirePermission(user, "products.view");
  return categoryOptions(includeId);
}

/** The category choices without a permission check: for services that have checked their own. */
export async function categoryOptions(includeId?: string | null) {
  const rows = await prisma.category.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, parentId: true, isActive: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const visible = (r: (typeof rows)[number]) =>
    r.id === includeId || (r.isActive && (!r.parentId || byId.get(r.parentId)?.isActive));
  const options: { value: string; label: string }[] = [];
  for (const root of rows.filter((r) => !r.parentId)) {
    if (visible(root)) options.push({ value: root.id, label: root.name });
    for (const child of rows.filter((r) => r.parentId === root.id)) {
      if (visible(child)) options.push({ value: child.id, label: `${root.name} › ${child.name}` });
    }
  }
  return options;
}

async function resolveParent(tx: TxClient, parentId: string | null, selfId?: string) {
  if (!parentId) return null;
  if (parentId === selfId) throw new BusinessRuleError("CATEGORY_PARENT", "A category cannot be its own parent.");
  const parent = await tx.category.findUnique({ where: { id: parentId } });
  if (!parent) throw new NotFoundError("Parent category");
  if (parent.parentId) {
    throw new BusinessRuleError("CATEGORY_DEPTH", "Subcategories can only be added to a top-level category.");
  }
  return parent;
}

async function assertSlugFree(tx: TxClient, slug: string, selfId?: string) {
  const clash = await tx.category.findUnique({ where: { slug }, select: { id: true } });
  if (clash && clash.id !== selfId) throw fieldConflict("name", "A category with this name already exists here.");
}

export async function createCategory(ctx: ServiceContext, input: CategoryInput) {
  requirePermission(ctx.user, "products.manage");
  return prisma.$transaction(async (tx) => {
    const parent = await resolveParent(tx, input.parentId);
    const slug = categorySlug(input.name, parent?.slug);
    await assertSlugFree(tx, slug);
    const created = await tx.category.create({ data: { ...input, parentId: parent?.id ?? null, slug } });
    await recordAudit(tx, ctx, {
      action: "category.created",
      entityType: "Category",
      entityId: created.id,
      changes: { name: created.name, parentId: created.parentId },
    });
    return created;
  });
}

export async function updateCategory(ctx: ServiceContext, id: string, input: CategoryInput) {
  requirePermission(ctx.user, "products.manage");
  return prisma.$transaction(async (tx) => {
    const before = await tx.category.findUnique({ where: { id }, include: { _count: { select: { children: true } } } });
    if (!before) throw new NotFoundError("Category");
    const parent = await resolveParent(tx, input.parentId, id);
    if (parent && before._count.children > 0) {
      throw new BusinessRuleError(
        "CATEGORY_DEPTH",
        "This category has subcategories, so it can't be moved under another category. Move its subcategories first.",
      );
    }
    const slug = categorySlug(input.name, parent?.slug);
    await assertSlugFree(tx, slug, id);
    const { _count, ...beforeRow } = before;
    void _count;
    const updated = await tx.category.update({ where: { id }, data: { ...input, parentId: parent?.id ?? null, slug } });

    // Children's slugs embed the parent's slug.
    if (slug !== before.slug) {
      const children = await tx.category.findMany({ where: { parentId: id }, select: { id: true, name: true } });
      for (const child of children) {
        await tx.category.update({ where: { id: child.id }, data: { slug: `${slug}/${slugPart(child.name)}` } });
      }
    }
    await recordAudit(tx, ctx, {
      action: "category.updated",
      entityType: "Category",
      entityId: id,
      changes: diffChanges(beforeRow, updated),
    });
    return updated;
  });
}

export async function deleteCategory(ctx: ServiceContext, id: string) {
  requirePermission(ctx.user, "products.manage");
  await prisma.$transaction(async (tx) => {
    const category = await tx.category.findUnique({
      where: { id },
      include: { _count: { select: { children: true, products: true } } },
    });
    if (!category) throw new NotFoundError("Category");
    if (category._count.children > 0 || category._count.products > 0) {
      throw new BusinessRuleError(
        "IN_USE",
        `"${category.name}" has ${category._count.products} product(s) and ${category._count.children} subcategory(ies). Deactivate it instead.`,
      );
    }
    await tx.category.delete({ where: { id } });
    await recordAudit(tx, ctx, {
      action: "category.deleted",
      entityType: "Category",
      entityId: id,
      changes: { name: category.name } as Prisma.InputJsonValue,
    });
  });
}
