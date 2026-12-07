import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError, ConflictError, NotFoundError } from "@/lib/errors";
import { can, requirePermission, type PermissionSubject } from "@/lib/permissions";
import { FITMENT_POSITION_LABELS } from "@/lib/catalog/constants";
import type { CompatibilityInput, FindPartsQuery } from "@/lib/validations/vehicles";
import { recordAudit } from "./audit.service";
import { loadEditableProduct, productSearchWhere } from "./product.service";
import { vehicleSelect } from "./vehicle.service";

/** Which vehicles a part fits, and the reverse search "which parts fit this vehicle". */

export async function addFitment(ctx: ServiceContext, productId: string, input: CompatibilityInput) {
  requirePermission(ctx.user, "products.manage");
  return prisma.$transaction(async (tx) => {
    await loadEditableProduct(tx, productId);
    const vehicle = await tx.vehicle.findUnique({ where: { id: input.vehicleId }, select: { id: true, isActive: true } });
    if (!vehicle) throw new NotFoundError("Vehicle");
    if (!vehicle.isActive) throw new BusinessRuleError("VEHICLE_INACTIVE", "This vehicle is inactive.");
    const existing = await tx.vehicleCompatibility.findUnique({
      where: { productId_vehicleId_position: { productId, vehicleId: input.vehicleId, position: input.position } },
    });
    if (existing) {
      throw new ConflictError(`This vehicle is already listed (${FITMENT_POSITION_LABELS[input.position].toLowerCase()}).`);
    }
    const created = await tx.vehicleCompatibility.create({ data: { ...input, productId, createdById: ctx.user.id } });
    await recordAudit(tx, ctx, {
      action: "product.fitment_added",
      entityType: "Product",
      entityId: productId,
      changes: { vehicleId: input.vehicleId, position: input.position },
    });
    return created;
  });
}

export async function removeFitment(ctx: ServiceContext, productId: string, fitmentId: string) {
  requirePermission(ctx.user, "products.manage");
  await prisma.$transaction(async (tx) => {
    await loadEditableProduct(tx, productId);
    const row = await tx.vehicleCompatibility.findFirst({ where: { id: fitmentId, productId } });
    if (!row) throw new NotFoundError("Vehicle fitment");
    await tx.vehicleCompatibility.delete({ where: { id: row.id } });
    await recordAudit(tx, ctx, {
      action: "product.fitment_removed",
      entityType: "Product",
      entityId: productId,
      changes: { vehicleId: row.vehicleId, position: row.position },
    });
  });
}

/**
 * Vehicles that match the filters. A vehicle matches a year when
 * yearFrom ≤ year ≤ yearTo, where an empty yearTo means "still produced".
 */
function vehicleWhere(query: FindPartsQuery): Prisma.VehicleWhereInput {
  return {
    modelId: query.modelId,
    model: { makeId: query.makeId },
    ...(query.vehicleId ? { id: query.vehicleId } : {}),
    ...(query.engineId ? { engineId: query.engineId } : {}),
    ...(query.year ? { yearFrom: { lte: query.year }, OR: [{ yearTo: null }, { yearTo: { gte: query.year } }] } : {}),
  };
}

export async function findPartsForVehicle(user: PermissionSubject, query: FindPartsQuery) {
  requirePermission(user, "products.view");
  const vehicles = vehicleWhere(query);
  const where: Prisma.ProductWhereInput = {
    AND: [{ archivedAt: null }, { fitments: { some: { vehicle: vehicles } } }, ...productSearchWhere(query.q)],
  };
  const [matchedVehicles, rows, total] = await Promise.all([
    prisma.vehicle.findMany({ where: vehicles, select: vehicleSelect, orderBy: [{ yearFrom: "asc" }, { chassisCode: "asc" }] }),
    prisma.product.findMany({
      where,
      orderBy: [{ category: { name: "asc" } }, { name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        sku: true,
        name: true,
        unit: true,
        sellingPrice: true,
        purchasePrice: true,
        status: true,
        manufacturerPartNumber: true,
        brand: { select: { name: true } },
        category: { select: { name: true, parent: { select: { name: true } } } },
        images: { select: { thumbPath: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 1 },
        fitments: {
          where: { vehicle: vehicles },
          select: { position: true, notes: true, vehicleId: true },
        },
      },
    }),
    prisma.product.count({ where }),
  ]);
  const showCost = can(user, "products.view_cost");
  return {
    vehicles: matchedVehicles,
    rows: rows.map((r) => (showCost ? r : { ...r, purchasePrice: null })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
