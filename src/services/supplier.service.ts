import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { normalizePhone, searchTokens } from "@/lib/catalog/normalize";
import type { PartyListQuery, SupplierInput } from "@/lib/validations/parties";
import { diffChanges, recordAudit } from "./audit.service";
import { nextSupplierCode } from "./code.service";

/**
 * Suppliers. Codes (SUP-0001) are generated. Suppliers are deactivated, never deleted,
 * because purchases and payments (Phase 4) will refer to them.
 */

export async function listSuppliers(user: PermissionSubject, query: PartyListQuery) {
  requirePermission(user, "suppliers.view");
  const and: Prisma.SupplierWhereInput[] = searchTokens(query.q).map((t) => ({
    OR: [
      { name: { contains: t, mode: "insensitive" } },
      { code: { contains: t, mode: "insensitive" } },
      { contactPerson: { contains: t, mode: "insensitive" } },
      { phone: { contains: normalizePhone(t) ?? t } },
    ],
  }));
  if (query.status) and.push({ isActive: query.status === "active" });
  const where: Prisma.SupplierWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.supplier.findMany({
      where,
      orderBy: [{ isActive: "desc" }, { name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.supplier.count({ where }),
  ]);
  return { rows, total, page: query.page, pageSize: query.pageSize };
}

export async function getSupplier(user: PermissionSubject, id: string) {
  requirePermission(user, "suppliers.view");
  const supplier = await prisma.supplier.findUnique({ where: { id }, include: { createdBy: { select: { fullName: true } } } });
  if (!supplier) throw new NotFoundError("Supplier");
  return supplier;
}

export async function createSupplier(ctx: ServiceContext, input: SupplierInput) {
  requirePermission(ctx.user, "suppliers.manage");
  return prisma.$transaction(async (tx) => {
    const created = await tx.supplier.create({
      data: { ...input, phone: normalizePhone(input.phone), code: await nextSupplierCode(tx), createdById: ctx.user.id },
    });
    await recordAudit(tx, ctx, {
      action: "supplier.created",
      entityType: "Supplier",
      entityId: created.id,
      changes: { code: created.code, name: created.name },
    });
    return created;
  });
}

export async function updateSupplier(ctx: ServiceContext, id: string, input: SupplierInput) {
  requirePermission(ctx.user, "suppliers.manage");
  return prisma.$transaction(async (tx) => {
    const before = await tx.supplier.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Supplier");
    const updated = await tx.supplier.update({ where: { id }, data: { ...input, phone: normalizePhone(input.phone) } });
    await recordAudit(tx, ctx, { action: "supplier.updated", entityType: "Supplier", entityId: id, changes: diffChanges(before, updated) });
    return updated;
  });
}

/**
 * Suppliers to choose from on purchase and payment forms (anyone who can see purchases). Active ones,
 * plus `includeId` so an edited purchase still shows a supplier deactivated since.
 */
export async function listSupplierOptions(user: PermissionSubject, opts: { includeId?: string } = {}) {
  requirePermission(user, "purchases.view");
  return prisma.supplier.findMany({
    where: opts.includeId ? { OR: [{ isActive: true }, { id: opts.includeId }] } : { isActive: true },
    select: { id: true, code: true, name: true, paymentTermsDays: true, isActive: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 2000,
  });
}
export type SupplierOption = Awaited<ReturnType<typeof listSupplierOptions>>[number];
