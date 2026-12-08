import { redirect } from "next/navigation";

/**
 * Page links for server-rendered lists. Pages are 1-based; the page lives in the URL (?page=3)
 * next to the list's other filters, which every page link keeps.
 */
export type PageParams = Record<string, string | string[] | undefined>;

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/** The list URL for page `page`, keeping every other parameter (page 1 has no ?page). */
export function pageHref(basePath: string, params: PageParams, page: number): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (k === "page") continue;
    if (typeof v === "string") qs.set(k, v);
    else if (Array.isArray(v)) for (const item of v) qs.append(k, item);
  }
  if (page > 1) qs.set("page", String(page));
  const s = qs.toString();
  return s ? `${basePath}?${s}` : basePath;
}

/**
 * Page numbers to show around the current one: always the first and last, the current with
 * `around` on each side, and null for a gap ("…"). E.g. 1 … 4 5 6 … 20.
 */
export function pageWindow(page: number, count: number, around = 1): (number | null)[] {
  const pages = new Set([1, count]);
  for (let p = page - around; p <= page + around; p++) if (p >= 1 && p <= count) pages.add(p);
  const sorted = [...pages].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev === 2) out.push(prev + 1); // a gap of one page: show it, not "…"
    else if (prev !== undefined && p - prev > 2) out.push(null);
    out.push(p);
  });
  return out;
}

/**
 * A page past the last one (an old bookmark, or rows removed since the link was made) would show
 * an empty table and "Showing 41–20 of 20". Send the browser to the last page that has rows.
 */
export function keepPageInRange(basePath: string, params: PageParams, result: { page: number; pageSize: number; total: number }): void {
  const last = pageCount(result.total, result.pageSize);
  if (result.page > last) redirect(pageHref(basePath, params, last));
}
