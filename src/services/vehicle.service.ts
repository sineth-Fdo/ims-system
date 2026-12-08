import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError, ConflictError, fieldConflict, NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { normalizeName, searchTokens } from "@/lib/catalog/normalize";
import type { EngineInput, MakeInput, ModelInput, VehicleInput, VehicleListQuery } from "@/lib/validations/vehicles";
import { diffChanges, recordAudit } from "./audit.service";

/**
 * Vehicle data: make → model → vehicle (a variant with years, chassis code and engine).
 * Engines are shared between models. Viewing needs products.view; changes need products.manage.
 */

// ── Makes ──────────────────────────────────────────────────────────────────

export async function listMakes(user: PermissionSubject, opts: { includeInactive?: boolean } = {}) {
  requirePermission(user, "products.view");
  const rows = await prisma.vehicleMake.findMany({
    where: opts.includeInactive ? {} : { isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, isActive: true, _count: { select: { models: true } } },
  });
  return rows.map(({ _count, ...r }) => ({ ...r, modelCount: _count.models }));
}

async function assertMakeNameFree(normalizedName: string, selfId?: string) {
  const clash = await prisma.vehicleMake.findUnique({ where: { normalizedName }, select: { id: true, name: true } });
  if (clash && clash.id !== selfId) throw fieldConflict("name", `${clash.name} already exists.`);
}

export async function createMake(ctx: ServiceContext, input: MakeInput) {
  requirePermission(ctx.user, "products.manage");
  const normalizedName = normalizeName(input.name);
  await assertMakeNameFree(normalizedName);
  return prisma.$transaction(async (tx) => {
    const created = await tx.vehicleMake.create({ data: { ...input, normalizedName } });
    await recordAudit(tx, ctx, { action: "vehicle_make.created", entityType: "VehicleMake", entityId: created.id, changes: { name: created.name } });
    return created;
  });
}

export async function updateMake(ctx: ServiceContext, id: string, input: MakeInput) {
  requirePermission(ctx.user, "products.manage");
  const normalizedName = normalizeName(input.name);
  await assertMakeNameFree(normalizedName, id);
  return prisma.$transaction(async (tx) => {
    const before = await tx.vehicleMake.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Make");
    const updated = await tx.vehicleMake.update({ where: { id }, data: { ...input, normalizedName } });
    await recordAudit(tx, ctx, { action: "vehicle_make.updated", entityType: "VehicleMake", entityId: id, changes: diffChanges(before, updated) });
    return updated;
  });
}

// ── Models ─────────────────────────────────────────────────────────────────

export async function listModels(user: PermissionSubject, opts: { makeId?: string; includeInactive?: boolean } = {}) {
  requirePermission(user, "products.view");
  const rows = await prisma.vehicleModel.findMany({
    where: { ...(opts.makeId ? { makeId: opts.makeId } : {}), ...(opts.includeInactive ? {} : { isActive: true }) },
    orderBy: [{ make: { name: "asc" } }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      isActive: true,
      makeId: true,
      make: { select: { name: true } },
      _count: { select: { vehicles: true } },
    },
  });
  return rows.map(({ _count, ...r }) => ({ ...r, vehicleCount: _count.vehicles }));
}

async function assertModelNameFree(makeId: string, normalizedName: string, selfId?: string) {
  const clash = await prisma.vehicleModel.findUnique({
    where: { makeId_normalizedName: { makeId, normalizedName } },
    select: { id: true, name: true },
  });
  if (clash && clash.id !== selfId) throw fieldConflict("name", `${clash.name} already exists for this make.`);
}

export async function createModel(ctx: ServiceContext, input: ModelInput) {
  requirePermission(ctx.user, "products.manage");
  const make = await prisma.vehicleMake.findUnique({ where: { id: input.makeId } });
  if (!make) throw fieldConflict("makeId", "This make no longer exists.");
  const normalizedName = normalizeName(input.name);
  await assertModelNameFree(input.makeId, normalizedName);
  return prisma.$transaction(async (tx) => {
    const created = await tx.vehicleModel.create({ data: { ...input, normalizedName } });
    await recordAudit(tx, ctx, {
      action: "vehicle_model.created",
      entityType: "VehicleModel",
      entityId: created.id,
      changes: { make: make.name, name: created.name },
    });
    return created;
  });
}

export async function updateModel(ctx: ServiceContext, id: string, input: ModelInput) {
  requirePermission(ctx.user, "products.manage");
  const normalizedName = normalizeName(input.name);
  await assertModelNameFree(input.makeId, normalizedName, id);
  return prisma.$transaction(async (tx) => {
    const before = await tx.vehicleModel.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Model");
    if (before.makeId !== input.makeId && !(await tx.vehicleMake.findUnique({ where: { id: input.makeId } }))) {
      throw fieldConflict("makeId", "This make no longer exists.");
    }
    const updated = await tx.vehicleModel.update({ where: { id }, data: { ...input, normalizedName } });
    await recordAudit(tx, ctx, { action: "vehicle_model.updated", entityType: "VehicleModel", entityId: id, changes: diffChanges(before, updated) });
    return updated;
  });
}

/**
 * Delete a make the shop doesn't use (e.g. one of the starter makes). Its models go with it, but
 * only while none of them has a vehicle: a make that vehicles (and so fitments) hang off is kept,
 * and can be deactivated instead, so no product's fitment list ever loses a vehicle.
 */
export async function deleteMake(ctx: ServiceContext, id: string) {
  requirePermission(ctx.user, "products.manage");
  await prisma.$transaction(async (tx) => {
    const make = await tx.vehicleMake.findUnique({ where: { id }, include: { models: { select: { id: true, name: true, _count: { select: { vehicles: true } } } } } });
    if (!make) throw new NotFoundError("Make");
    const vehicles = make.models.reduce((n, m) => n + m._count.vehicles, 0);
    if (vehicles > 0) {
      throw new BusinessRuleError("IN_USE", `${make.name} has ${vehicles} vehicle(s). Delete those vehicles first, or deactivate the make to hide it.`);
    }
    await tx.vehicleModel.deleteMany({ where: { makeId: id } });
    await tx.vehicleMake.delete({ where: { id } });
    await recordAudit(tx, ctx, {
      action: "vehicle_make.deleted",
      entityType: "VehicleMake",
      entityId: id,
      changes: { name: make.name, models: make.models.map((m) => m.name) },
    });
  });
}

/** Delete a model with no vehicles; one with vehicles can be deactivated instead. */
export async function deleteModel(ctx: ServiceContext, id: string) {
  requirePermission(ctx.user, "products.manage");
  await prisma.$transaction(async (tx) => {
    const model = await tx.vehicleModel.findUnique({ where: { id }, include: { make: { select: { name: true } }, _count: { select: { vehicles: true } } } });
    if (!model) throw new NotFoundError("Model");
    if (model._count.vehicles > 0) {
      throw new BusinessRuleError("IN_USE", `${model.make.name} ${model.name} has ${model._count.vehicles} vehicle(s). Delete those vehicles first, or deactivate the model to hide it.`);
    }
    await tx.vehicleModel.delete({ where: { id } });
    await recordAudit(tx, ctx, { action: "vehicle_model.deleted", entityType: "VehicleModel", entityId: id, changes: { make: model.make.name, name: model.name } });
  });
}

// ── Engines ────────────────────────────────────────────────────────────────

export async function listEngines(user: PermissionSubject) {
  requirePermission(user, "products.view");
  const rows = await prisma.vehicleEngine.findMany({
    orderBy: { code: "asc" },
    select: { id: true, code: true, capacityCc: true, fuelType: true, notes: true, _count: { select: { vehicles: true } } },
  });
  return rows.map(({ _count, ...r }) => ({ ...r, vehicleCount: _count.vehicles }));
}

async function assertEngineCodeFree(code: string, selfId?: string) {
  const clash = await prisma.vehicleEngine.findUnique({ where: { code }, select: { id: true } });
  if (clash && clash.id !== selfId) throw fieldConflict("code", `Engine ${code} already exists.`);
}

export async function createEngine(ctx: ServiceContext, input: EngineInput) {
  requirePermission(ctx.user, "products.manage");
  await assertEngineCodeFree(input.code);
  return prisma.$transaction(async (tx) => {
    const created = await tx.vehicleEngine.create({ data: input });
    await recordAudit(tx, ctx, { action: "vehicle_engine.created", entityType: "VehicleEngine", entityId: created.id, changes: { code: created.code } });
    return created;
  });
}

export async function updateEngine(ctx: ServiceContext, id: string, input: EngineInput) {
  requirePermission(ctx.user, "products.manage");
  await assertEngineCodeFree(input.code, id);
  return prisma.$transaction(async (tx) => {
    const before = await tx.vehicleEngine.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Engine");
    const updated = await tx.vehicleEngine.update({ where: { id }, data: input });
    await recordAudit(tx, ctx, { action: "vehicle_engine.updated", entityType: "VehicleEngine", entityId: id, changes: diffChanges(before, updated) });
    return updated;
  });
}

/** Delete an engine no vehicle uses. */
export async function deleteEngine(ctx: ServiceContext, id: string) {
  requirePermission(ctx.user, "products.manage");
  await prisma.$transaction(async (tx) => {
    const engine = await tx.vehicleEngine.findUnique({ where: { id }, include: { _count: { select: { vehicles: true } } } });
    if (!engine) throw new NotFoundError("Engine");
    if (engine._count.vehicles > 0) {
      throw new BusinessRuleError("IN_USE", `Engine ${engine.code} is fitted to ${engine._count.vehicles} vehicle(s). Remove it from those vehicles first.`);
    }
    await tx.vehicleEngine.delete({ where: { id } });
    await recordAudit(tx, ctx, { action: "vehicle_engine.deleted", entityType: "VehicleEngine", entityId: id, changes: { code: engine.code } });
  });
}

// ── Vehicles (variants) ────────────────────────────────────────────────────

export const vehicleSelect = {
  id: true,
  modelId: true,
  generation: true,
  chassisCode: true,
  yearFrom: true,
  yearTo: true,
  engineId: true,
  fuelType: true,
  transmission: true,
  notes: true,
  isActive: true,
  model: { select: { id: true, name: true, makeId: true, make: { select: { id: true, name: true } } } },
  engine: { select: { id: true, code: true } },
} satisfies Prisma.VehicleSelect;

export type VehicleRow = Prisma.VehicleGetPayload<{ select: typeof vehicleSelect }>;

export async function listVehicles(user: PermissionSubject, query: VehicleListQuery) {
  requirePermission(user, "products.view");
  const and: Prisma.VehicleWhereInput[] = searchTokens(query.q).map((t) => ({
    OR: [
      { model: { name: { contains: t, mode: "insensitive" } } },
      { model: { make: { name: { contains: t, mode: "insensitive" } } } },
      { chassisCode: { contains: t, mode: "insensitive" } },
      { generation: { contains: t, mode: "insensitive" } },
      { engine: { code: { contains: t, mode: "insensitive" } } },
      ...(/^\d{4}$/.test(t) ? [{ yearFrom: { lte: Number(t) }, OR: [{ yearTo: null }, { yearTo: { gte: Number(t) } }] }] : []),
    ],
  }));
  if (query.modelId) and.push({ modelId: query.modelId });
  if (query.makeId) and.push({ model: { makeId: query.makeId } });
  if (query.status) and.push({ isActive: query.status === "active" });
  const where: Prisma.VehicleWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.vehicle.findMany({
      where,
      select: { ...vehicleSelect, _count: { select: { fitments: true } } },
      orderBy: [{ model: { make: { name: "asc" } } }, { model: { name: "asc" } }, { yearFrom: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.vehicle.count({ where }),
  ]);
  return {
    rows: rows.map(({ _count, ...r }) => ({ ...r, fitmentCount: _count.fitments })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Active variants of one model, for the "fits these vehicles" picker. */
export async function listVehiclesForModel(user: PermissionSubject, modelId: string) {
  requirePermission(user, "products.view");
  return prisma.vehicle.findMany({
    where: { modelId, isActive: true },
    select: vehicleSelect,
    orderBy: [{ yearFrom: "asc" }, { chassisCode: "asc" }],
  });
}

async function assertVehicleRefs(input: VehicleInput) {
  const model = await prisma.vehicleModel.findUnique({ where: { id: input.modelId }, select: { id: true } });
  if (!model) throw fieldConflict("modelId", "This model no longer exists.");
  if (input.engineId) {
    const engine = await prisma.vehicleEngine.findUnique({ where: { id: input.engineId }, select: { id: true } });
    if (!engine) throw fieldConflict("engineId", "This engine no longer exists.");
  }
}

/** Exactly the same variant twice would split fitment data between two rows. */
async function assertNotDuplicate(input: VehicleInput, selfId?: string) {
  const same = await prisma.vehicle.findFirst({
    where: {
      modelId: input.modelId,
      generation: input.generation,
      chassisCode: input.chassisCode,
      yearFrom: input.yearFrom,
      yearTo: input.yearTo,
      engineId: input.engineId,
      fuelType: input.fuelType,
      transmission: input.transmission,
      ...(selfId ? { id: { not: selfId } } : {}),
    },
    select: { id: true },
  });
  if (same) throw new ConflictError("This vehicle already exists with the same details.");
}

export async function createVehicle(ctx: ServiceContext, input: VehicleInput) {
  requirePermission(ctx.user, "products.manage");
  await assertVehicleRefs(input);
  await assertNotDuplicate(input);
  return prisma.$transaction(async (tx) => {
    const created = await tx.vehicle.create({ data: input });
    await recordAudit(tx, ctx, {
      action: "vehicle.created",
      entityType: "Vehicle",
      entityId: created.id,
      changes: diffChanges({}, { ...input }),
    });
    return created;
  });
}

export async function updateVehicle(ctx: ServiceContext, id: string, input: VehicleInput) {
  requirePermission(ctx.user, "products.manage");
  await assertVehicleRefs(input);
  await assertNotDuplicate(input, id);
  return prisma.$transaction(async (tx) => {
    const before = await tx.vehicle.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Vehicle");
    const updated = await tx.vehicle.update({ where: { id }, data: input });
    await recordAudit(tx, ctx, { action: "vehicle.updated", entityType: "Vehicle", entityId: id, changes: diffChanges(before, updated) });
    return updated;
  });
}

export async function deleteVehicle(ctx: ServiceContext, id: string) {
  requirePermission(ctx.user, "products.manage");
  await prisma.$transaction(async (tx) => {
    const vehicle = await tx.vehicle.findUnique({ where: { id }, include: { _count: { select: { fitments: true } } } });
    if (!vehicle) throw new NotFoundError("Vehicle");
    if (vehicle._count.fitments > 0) {
      throw new BusinessRuleError("IN_USE", `${vehicle._count.fitments} product(s) are listed as fitting this vehicle. Deactivate it instead.`);
    }
    await tx.vehicle.delete({ where: { id } });
    await recordAudit(tx, ctx, { action: "vehicle.deleted", entityType: "Vehicle", entityId: id });
  });
}
