import { z } from "zod";
import { FitmentPosition, FuelType, Transmission } from "@/generated/prisma/enums";
import { MAX_VEHICLE_YEAR, MIN_VEHICLE_YEAR } from "@/lib/catalog/constants";
import { activeStatusFilter, optionalInt, optionalRef, optionalText, paginationQuery, requiredText, uuid } from "./common";

const optionalEnum = <T extends Record<string, string>>(e: T) =>
  z
    .union([z.enum(e), z.literal(""), z.literal("none")])
    .nullish()
    .transform((v) => (v && v !== "none" ? (v as T[keyof T]) : null));

export const makeInputSchema = z.object({
  name: requiredText(60, "Make"),
  isActive: z.boolean().default(true),
});
export type MakeInput = z.infer<typeof makeInputSchema>;

export const modelInputSchema = z.object({
  makeId: uuid,
  name: requiredText(60, "Model"),
  isActive: z.boolean().default(true),
});
export type ModelInput = z.infer<typeof modelInputSchema>;

export const engineInputSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9 ._/-]{0,29}$/, "Use letters, digits, spaces and . _ / - (max 30)"),
  capacityCc: optionalInt(1, 20000),
  fuelType: optionalEnum(FuelType),
  notes: optionalText(200),
});
export type EngineInput = z.infer<typeof engineInputSchema>;

const year = z.union([z.number(), z.string().trim()]).transform((v, ctx) => {
  const n = typeof v === "number" ? v : Number(v);
  if (v === "" || !Number.isInteger(n) || n < MIN_VEHICLE_YEAR || n > MAX_VEHICLE_YEAR) {
    ctx.addIssue({ code: "custom", message: `Enter a year from ${MIN_VEHICLE_YEAR} to ${MAX_VEHICLE_YEAR}` });
    return z.NEVER;
  }
  return n;
});

export const vehicleInputSchema = z
  .object({
    modelId: uuid,
    generation: optionalText(40),
    chassisCode: z
      .string()
      .trim()
      .toUpperCase()
      .max(30, "At most 30 characters")
      .nullish()
      .transform((v) => (v ? v : null)),
    yearFrom: year,
    /** Blank = still produced. */
    yearTo: optionalInt(MIN_VEHICLE_YEAR, MAX_VEHICLE_YEAR),
    engineId: optionalRef,
    fuelType: optionalEnum(FuelType),
    transmission: optionalEnum(Transmission),
    notes: optionalText(300),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.yearTo !== null && v.yearTo < v.yearFrom) {
      ctx.addIssue({ code: "custom", path: ["yearTo"], message: "Must be the same as or after the first year" });
    }
  });
export type VehicleInput = z.infer<typeof vehicleInputSchema>;
export type VehicleFormValues = z.input<typeof vehicleInputSchema>;

export const vehicleListQuery = paginationQuery.extend({
  makeId: uuid.optional().catch(undefined),
  modelId: uuid.optional().catch(undefined),
  status: activeStatusFilter,
});
export type VehicleListQuery = z.infer<typeof vehicleListQuery>;

export const compatibilityInputSchema = z.object({
  vehicleId: uuid,
  position: z.enum(FitmentPosition).default("ANY"),
  notes: optionalText(200),
});
export type CompatibilityInput = z.infer<typeof compatibilityInputSchema>;

/** "Find parts for a vehicle": make and model are required, the rest narrows the result. */
export const findPartsQuery = paginationQuery.extend({
  makeId: uuid,
  modelId: uuid,
  year: z.coerce.number().int().min(MIN_VEHICLE_YEAR).max(MAX_VEHICLE_YEAR).optional().catch(undefined),
  engineId: uuid.optional().catch(undefined),
  vehicleId: uuid.optional().catch(undefined),
});
export type FindPartsQuery = z.infer<typeof findPartsQuery>;
