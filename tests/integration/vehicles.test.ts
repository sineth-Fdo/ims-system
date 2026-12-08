import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError, ConflictError } from "@/lib/errors";
import { productInputSchema } from "@/lib/validations/catalog";
import { vehicleInputSchema } from "@/lib/validations/vehicles";
import { createProduct } from "@/services/product.service";
import { createEngine, createMake, createModel, createVehicle, deleteEngine, deleteMake, deleteModel, deleteVehicle, updateMake } from "@/services/vehicle.service";
import { STARTER_VEHICLE_MAKES, seedReferenceData } from "../../prisma/seed-data";
import { normalizeName } from "@/lib/catalog/normalize";
import { addFitment, findPartsForVehicle } from "@/services/fitment.service";
import { newContext, uniq } from "./helpers";

async function setup() {
  const owner = await newContext("owner");
  const make = await createMake(owner, { name: `Toyota ${uniq()}`, isActive: true });
  const axio = await createModel(owner, { makeId: make.id, name: "Axio", isActive: true });
  const engine = await createEngine(owner, vehicleEngine(`1NZ-${uniq()}`));
  const vehicle = (v: Record<string, unknown>) => createVehicle(owner, vehicleInputSchema.parse({ modelId: axio.id, ...v }));
  const product = async (name: string) =>
    createProduct(owner, productInputSchema.parse({ name: `${name} ${uniq()}`, unit: "pcs", sellingPrice: "100", reorderLevel: "1" }));
  return { owner, make, axio, engine, vehicle, product };
}

function vehicleEngine(code: string) {
  return { code: code.toUpperCase(), capacityCc: 1496, fuelType: "PETROL" as const, notes: null };
}

describe("find parts for a vehicle", () => {
  it("matches by year range, treating an empty end year as still produced", async () => {
    const { owner, make, axio, vehicle, product } = await setup();
    const nze141 = await vehicle({ chassisCode: "NZE141", yearFrom: 2006, yearTo: 2012 });
    const nze161 = await vehicle({ chassisCode: "NZE161", yearFrom: 2012, yearTo: "" }); // still produced
    const oldFilter = await product("Filter for 141");
    const newFilter = await product("Filter for 161");
    await addFitment(owner, oldFilter.id, { vehicleId: nze141.id, position: "ANY", notes: null });
    await addFitment(owner, newFilter.id, { vehicleId: nze161.id, position: "ANY", notes: null });

    const ids = async (year?: number) =>
      (await findPartsForVehicle(owner.user, { page: 1, pageSize: 50, makeId: make.id, modelId: axio.id, year })).rows.map((r) => r.id).sort();

    expect(await ids(2008)).toEqual([oldFilter.id]);
    expect(await ids(2012)).toEqual([oldFilter.id, newFilter.id].sort()); // both cover 2012
    expect(await ids(2030)).toEqual([newFilter.id]);
    expect(await ids(2005)).toEqual([]);
    expect(await ids()).toEqual([oldFilter.id, newFilter.id].sort());
  });

  it("narrows by engine and leaves out archived products", async () => {
    const { owner, make, axio, engine, vehicle, product } = await setup();
    const withEngine = await vehicle({ yearFrom: 2010, yearTo: 2015, engineId: engine.id });
    const otherEngine = await vehicle({ yearFrom: 2010, yearTo: 2015, generation: "diesel" });
    const a = await product("Spark plug");
    const b = await product("Glow plug");
    await addFitment(owner, a.id, { vehicleId: withEngine.id, position: "ANY", notes: null });
    await addFitment(owner, b.id, { vehicleId: otherEngine.id, position: "ANY", notes: null });

    const result = await findPartsForVehicle(owner.user, { page: 1, pageSize: 50, makeId: make.id, modelId: axio.id, engineId: engine.id });
    expect(result.rows.map((r) => r.id)).toEqual([a.id]);

    await prisma.product.update({ where: { id: a.id }, data: { archivedAt: new Date() } });
    const after = await findPartsForVehicle(owner.user, { page: 1, pageSize: 50, makeId: make.id, modelId: axio.id, engineId: engine.id });
    expect(after.rows).toHaveLength(0);
  });
});

describe("vehicle data rules", () => {
  it("rejects an end year before the start year, in the form and in the database", async () => {
    const { axio } = await setup();
    expect(vehicleInputSchema.safeParse({ modelId: axio.id, yearFrom: 2015, yearTo: 2010 }).success).toBe(false);
    await expect(prisma.vehicle.create({ data: { modelId: axio.id, yearFrom: 2015, yearTo: 2010 } })).rejects.toThrow(/vehicle_year_range/);
  });

  it("rejects duplicate makes, models (ignoring case) and identical vehicles", async () => {
    const { owner, make, vehicle } = await setup();
    await expect(createMake(owner, { name: make.name.toUpperCase(), isActive: true })).rejects.toBeInstanceOf(AppError);
    await expect(createModel(owner, { makeId: make.id, name: " axio ", isActive: true })).rejects.toBeInstanceOf(AppError);
    await vehicle({ chassisCode: "NZE161", yearFrom: 2012, yearTo: 2017 });
    await expect(vehicle({ chassisCode: "nze161", yearFrom: 2012, yearTo: 2017 })).rejects.toBeInstanceOf(ConflictError);
  });

  it("lists a fitment only once per position, and won't delete a vehicle that has fitments", async () => {
    const { owner, vehicle, product } = await setup();
    const v = await vehicle({ yearFrom: 2012, yearTo: 2017 });
    const p = await product("Shock absorber");
    await addFitment(owner, p.id, { vehicleId: v.id, position: "FRONT", notes: null });
    await expect(addFitment(owner, p.id, { vehicleId: v.id, position: "FRONT", notes: null })).rejects.toBeInstanceOf(ConflictError);
    await addFitment(owner, p.id, { vehicleId: v.id, position: "REAR", notes: null });
    await expect(deleteVehicle(owner, v.id)).rejects.toMatchObject({ code: "IN_USE" });
  });
});

describe("managing makes, models and engines", () => {
  it("deletes an unused make with its unused models, and records it in the audit log", async () => {
    const owner = await newContext("owner");
    const make = await createMake(owner, { name: `Unused ${uniq()}`, isActive: true });
    const model = await createModel(owner, { makeId: make.id, name: "Old model", isActive: true });
    await deleteMake(owner, make.id);
    expect(await prisma.vehicleMake.findUnique({ where: { id: make.id } })).toBeNull();
    expect(await prisma.vehicleModel.findUnique({ where: { id: model.id } })).toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { action: "vehicle_make.deleted", entityId: make.id } });
    expect(audit?.changes).toMatchObject({ name: make.name, models: ["Old model"] });
  });

  it("keeps a make, model or engine that a vehicle uses (deactivate instead)", async () => {
    const { owner, make, axio, engine, vehicle } = await setup();
    await vehicle({ yearFrom: 2012, yearTo: 2017, engineId: engine.id });
    await expect(deleteMake(owner, make.id)).rejects.toMatchObject({ code: "IN_USE" });
    await expect(deleteModel(owner, axio.id)).rejects.toMatchObject({ code: "IN_USE" });
    await expect(deleteEngine(owner, engine.id)).rejects.toMatchObject({ code: "IN_USE" });
    expect(await prisma.vehicleModel.findUnique({ where: { id: axio.id } })).not.toBeNull();
    // Deactivating still works.
    expect((await updateMake(owner, make.id, { name: make.name, isActive: false })).isActive).toBe(false);
  });

  it("deletes an unused model and engine; only managers may delete", async () => {
    const { owner, make, engine } = await setup();
    const spare = await createModel(owner, { makeId: make.id, name: `Spare ${uniq()}`, isActive: true });
    const cashier = await newContext("cashier");
    await expect(deleteModel(cashier, spare.id)).rejects.toMatchObject({ status: 403 });
    await deleteModel(owner, spare.id);
    await deleteEngine(owner, engine.id);
    expect(await prisma.vehicleModel.findUnique({ where: { id: spare.id } })).toBeNull();
    expect(await prisma.vehicleEngine.findUnique({ where: { id: engine.id } })).toBeNull();
    await expect(deleteModel(owner, spare.id)).rejects.toMatchObject({ status: 404 });
  });

  it("running the seed again doesn't bring back starter makes the shop deleted or renamed", async () => {
    const owner = await newContext("owner");
    const starter = await prisma.vehicleMake.findUniqueOrThrow({ where: { normalizedName: normalizeName(STARTER_VEHICLE_MAKES.at(-1)!) } });
    await deleteMake(owner, starter.id); // no test gives this starter make any vehicles
    await seedReferenceData(prisma as unknown as Parameters<typeof seedReferenceData>[0]);
    expect(await prisma.vehicleMake.findUnique({ where: { normalizedName: starter.normalizedName } })).toBeNull();
  });
});
