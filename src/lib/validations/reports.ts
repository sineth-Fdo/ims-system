import { z } from "zod";
import { GROUPINGS } from "@/lib/reports/period";
import { SLOW_MOVING_DAYS, STOCK_LOCATION_FILTERS } from "@/lib/reports/catalog";
import { dateOnly } from "./common";

/**
 * Report URLs: /reports/sales?view=products&from=2026-12-01&to=2026-12-09&sort=netSales&dir=desc.
 * Every parameter is optional and a bad value falls back to its default, so a hand-edited or
 * outdated link still opens a sensible report instead of an error.
 */
export const reportQuery = z.object({
  view: z.string().trim().max(40).optional().catch(undefined),
  from: dateOnly.optional().catch(undefined),
  to: dateOnly.optional().catch(undefined),
  group: z.enum(GROUPINGS).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
  location: z.enum(STOCK_LOCATION_FILTERS.map((l) => l.value) as [string, ...string[]]).optional().catch(undefined),
  days: z.coerce
    .number()
    .int()
    .refine((d) => (SLOW_MOVING_DAYS as readonly number[]).includes(d))
    .optional()
    .catch(undefined),
  asOf: dateOnly.optional().catch(undefined),
  sort: z.string().trim().max(40).optional().catch(undefined),
  dir: z.enum(["asc", "desc"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).default(1).catch(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50).catch(50),
});
export type ReportQuery = z.infer<typeof reportQuery>;
