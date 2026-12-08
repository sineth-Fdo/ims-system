/**
 * Report links keep the report's state in the URL (shareable, back button works). These helpers
 * build a link from the current parameters with some changed: `null` removes a parameter.
 */
export type SearchParams = Record<string, string | string[] | undefined>;

export function withParams(base: string, params: SearchParams, updates: Record<string, string | null | undefined> = {}): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (typeof v === "string" && v !== "") qs.set(k, v);
  for (const [k, v] of Object.entries(updates)) {
    if (v === null || v === undefined || v === "") qs.delete(k);
    else qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

/** Parameters that carry over when switching to another view of the same report group. */
export const SHARED_REPORT_PARAMS = ["from", "to", "group"] as const;

export function viewHref(base: string, params: SearchParams, view: string): string {
  const kept: SearchParams = {};
  for (const k of SHARED_REPORT_PARAMS) kept[k] = params[k];
  return withParams(base, kept, { view });
}
