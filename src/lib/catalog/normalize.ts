/**
 * Normalization rules for catalog data. Pure functions, shared by the browser (forms), the
 * server (services) and the seed, so every layer agrees on what counts as "the same".
 */

/**
 * Part numbers are matched ignoring case, spaces, dashes, dots and slashes:
 * "90915-YZZE1", "90915 yzze1" and "90915.YZZE1" are all "90915YZZE1".
 */
export function normalizePartNumber(value: string): string {
  return value.normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** Names are compared case-insensitively with collapsed whitespace ("DENSO " = "Denso"). */
export function normalizeName(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** One level of a category slug: "Brake Pads/Shoes" → "brake-pads-shoes". */
export function slugPart(name: string): string {
  return normalizeName(name).replace(/[\s/]+/g, "-");
}

/** "engine" for a top-level category, "engine/filters" for a subcategory. */
export function categorySlug(name: string, parentSlug?: string | null): string {
  return parentSlug ? `${parentSlug}/${slugPart(name)}` : slugPart(name);
}

/**
 * Search words: "brak pad" → ["brak", "pad"]. Every word must match somewhere (AND), so
 * a partly typed query still narrows the list. Capped so a pasted paragraph can't build a huge query.
 */
export function searchTokens(q: string | null | undefined, max = 6): string[] {
  if (!q) return [];
  return q
    .normalize("NFKC")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, max);
}

/** Phone numbers are stored without spaces, dashes or brackets: "077 123-4567" → "0771234567". */
export function normalizePhone(value: string | null): string | null {
  if (!value) return null;
  return value.replace(/[\s()-]/g, "");
}
