/** Display helpers for catalog records. Pure, used by Server and Client Components. */

export function yearRange(yearFrom: number, yearTo: number | null): string {
  if (yearTo === null) return `${yearFrom}–present`;
  return yearFrom === yearTo ? String(yearFrom) : `${yearFrom}–${yearTo}`;
}

type VehicleLike = {
  generation?: string | null;
  chassisCode?: string | null;
  yearFrom: number;
  yearTo: number | null;
  model: { name: string; make: { name: string } };
  engine?: { code: string } | null;
};

/** "Toyota Axio NZE161 (2012–2017) · 1NZ-FE" */
export function vehicleLabel(v: VehicleLike): string {
  const parts = [v.model.make.name, v.model.name, v.generation, v.chassisCode].filter(Boolean).join(" ");
  const engine = v.engine?.code ? ` · ${v.engine.code}` : "";
  return `${parts} (${yearRange(v.yearFrom, v.yearTo)})${engine}`;
}

/** "Engine › Filters" */
export function categoryLabel(c: { name: string; parent?: { name: string } | null }): string {
  return c.parent ? `${c.parent.name} › ${c.name}` : c.name;
}
