import type { FitmentPosition, FuelType, PartNumberType, Transmission } from "@/generated/prisma/enums";

/** Selling units. Fractional quantities are allowed per product (e.g. engine oil sold by the litre). */
export const UNITS = [
  { value: "pcs", label: "Pieces (pcs)" },
  { value: "set", label: "Set" },
  { value: "pair", label: "Pair" },
  { value: "kit", label: "Kit" },
  { value: "box", label: "Box" },
  { value: "bottle", label: "Bottle" },
  { value: "can", label: "Can" },
  { value: "roll", label: "Roll" },
  { value: "L", label: "Litre (L)" },
  { value: "ml", label: "Millilitre (ml)" },
  { value: "m", label: "Metre (m)" },
  { value: "kg", label: "Kilogram (kg)" },
  { value: "g", label: "Gram (g)" },
] as const;
export const UNIT_VALUES = UNITS.map((u) => u.value) as [string, ...string[]];

export const PART_NUMBER_TYPE_LABELS: Record<PartNumberType, string> = {
  OEM: "OEM (genuine)",
  ALTERNATE: "Alternate / aftermarket",
  SUPERSEDED: "Superseded (old number)",
};

export const FITMENT_POSITION_LABELS: Record<FitmentPosition, string> = {
  ANY: "Any position",
  FRONT: "Front",
  REAR: "Rear",
  LEFT: "Left",
  RIGHT: "Right",
  FRONT_LEFT: "Front left",
  FRONT_RIGHT: "Front right",
  REAR_LEFT: "Rear left",
  REAR_RIGHT: "Rear right",
};

export const FUEL_TYPE_LABELS: Record<FuelType, string> = {
  PETROL: "Petrol",
  DIESEL: "Diesel",
  HYBRID: "Hybrid",
  ELECTRIC: "Electric",
  LPG: "LPG",
  OTHER: "Other",
};

export const TRANSMISSION_LABELS: Record<Transmission, string> = {
  MANUAL: "Manual",
  AUTOMATIC: "Automatic",
  CVT: "CVT",
  OTHER: "Other",
};

/** Vehicle years accepted by forms and the database CHECK. */
export const MIN_VEHICLE_YEAR = 1900;
export const MAX_VEHICLE_YEAR = 2100;

/** Select value meaning "nothing selected" (Radix Select does not allow an empty-string value). */
export const NONE = "none" as const;

export function labelOptions<T extends string>(labels: Record<T, string>) {
  return (Object.entries(labels) as [T, string][]).map(([value, label]) => ({ value, label }));
}
