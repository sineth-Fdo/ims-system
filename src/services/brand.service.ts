import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError, fieldConflict, NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { normalizeName } from "@/lib/catalog/normalize";
import type { BrandInput, BrandListQuery } from "@/lib/validations/catalog";
import { diffChanges, recordAudit } from "./audit.service";

/** Brands. Names are unique ignoring case and spacing ("Denso" = "DENSO "). */

export async function listBrands(user: PermissionSubject, query: BrandListQuery) {
  requirePermission(user, "products.view");
  const where: Prisma.BrandWhereInput = {
    ...(query.q ? { name: { contains: query.q, mode: "insensitive" } } : {}),
    ...(query.status ? { isActive: query.status === "active" } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.brand.findMany({
      where,
      orderBy: [{ isActive: "desc" }, { name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: { id: true, name: true, isActive: true, _count: { select: { products: true } } },
    }),
    prisma.brand.count({ where }),
  ]);
  return {
    rows: rows.map(({ _count, ...r }) => ({ ...r, productCount: _count.products })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Choices for the product form and filters: active brands, plus the one already selected. */
export async function listBrandOptions(user: PermissionSubject, includeId?: string | null) {
  requirePermission(user, "products.view");
  const rows = await prisma.brand.findMany({
    where: { OR: [{ isActive: true }, ...(includeId ? [{ id: includeId }] : [])] },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  return rows.map((b) => ({ value: b.id, label: b.name }));
}

async function assertNameFree(normalizedName: string, selfId?: string) {
  const clash = await prisma.brand.findUnique({ where: { normalizedName }, select: { id: true, name: true } });
  if (clash && clash.id !== selfId) throw fieldConflict("name", `The brand "${clash.name}" already exists.`);
}

export async function createBrand(ctx: ServiceContext, input: BrandInput) {
  requirePermission(ctx.user, "products.manage");
  const normalizedName = normalizeName(input.name);
  await assertNameFree(normalizedName);
  return prisma.$transaction(async (tx) => {
    const created = await tx.brand.create({ data: { ...input, normalizedName } });
    await recordAudit(tx, ctx, { action: "brand.created", entityType: "Brand", entityId: created.id, changes: { name: created.name } });
    return created;
  });
}

export async function updateBrand(ctx: ServiceContext, id: string, input: BrandInput) {
  requirePermission(ctx.user, "products.manage");
  const normalizedName = normalizeName(input.name);
  await assertNameFree(normalizedName, id);
  return prisma.$transaction(async (tx) => {
    const before = await tx.brand.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Brand");
    const updated = await tx.brand.update({ where: { id }, data: { ...input, normalizedName } });
    await recordAudit(tx, ctx, { action: "brand.updated", entityType: "Brand", entityId: id, changes: diffChanges(before, updated) });
    return updated;
  });
}

export async function deleteBrand(ctx: ServiceContext, id: string) {
  requirePermission(ctx.user, "products.manage");
  await prisma.$transaction(async (tx) => {
    const brand = await tx.brand.findUnique({ where: { id }, include: { _count: { select: { products: true } } } });
    if (!brand) throw new NotFoundError("Brand");
    if (brand._count.products > 0) {
      throw new BusinessRuleError("IN_USE", `"${brand.name}" is used by ${brand._count.products} product(s). Deactivate it instead.`);
    }
    await tx.brand.delete({ where: { id } });
    await recordAudit(tx, ctx, { action: "brand.deleted", entityType: "Brand", entityId: id, changes: { name: brand.name } });
  });
}
