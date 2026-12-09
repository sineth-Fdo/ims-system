import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Security guard: every API route handler must go through withApi (authenticated),
 * withPublicApi (explicitly public) or withCronApi (scheduled jobs, secret-protected).
 * A new endpoint that forgets the wrapper fails this test.
 */
const APP_DIR = path.resolve(import.meta.dirname, "../../src/app");
// Non-API routes that are public by design (email link landing). Review before adding to this list.
const ALLOWED_UNWRAPPED = new Set(["auth/confirm/route.ts"]);
const PUBLIC_API = new Set(["api/auth/login/route.ts", "api/auth/logout/route.ts", "api/auth/forgot-password/route.ts", "api/health/route.ts"]);
const CRON_PREFIX = "api/cron/";

/**
 * Authenticated endpoints with no route-level permission. Each one must say who may call it and
 * where the check happens instead. Anything else must name a permission in withApi({ permission }).
 */
const NO_ROUTE_PERMISSION: Record<string, string> = {
  "POST api/auth/password/route.ts": "any signed-in user changes their own password (rate-limited per user)",
  "PATCH api/profile/route.ts": "any signed-in user edits their own name and phone",
  "GET api/payment-methods/route.ts": "active methods feed the POS and payment screens; listPaymentMethods needs settings.view for inactive ones",
  "GET api/tax-rates/route.ts": "listTaxRates needs settings.view or products.manage",
  "GET api/reports/[group]/export/route.ts": "buildReport checks the permission of the requested report group",
};

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

describe("route handlers", () => {
  const files = routeFiles(APP_DIR).map((f) => path.relative(APP_DIR, f).split(path.sep).join("/"));

  it("finds the route handlers", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  const exports = files.flatMap((file) => {
    const source = readFileSync(path.join(APP_DIR, file), "utf8");
    return [...source.matchAll(/export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=\s*withApi\s*(?:<[^>]*>)?\(\s*\{([^}]*)\}/g)].map(
      ([, method, options]) => ({ key: `${method} ${file}`, options }),
    );
  });

  it.each(files)("%s wraps every exported method", (file) => {
    if (ALLOWED_UNWRAPPED.has(file)) return;
    const source = readFileSync(path.join(APP_DIR, file), "utf8");
    const exported = [...source.matchAll(/export\s+(?:const|async function|function)\s+(GET|POST|PUT|PATCH|DELETE)\b(.*)/g)];
    expect(exported.length, "no HTTP handlers exported").toBeGreaterThan(0);
    for (const [, method, rest] of exported) {
      const expected = PUBLIC_API.has(file) ? "withPublicApi" : file.startsWith(CRON_PREFIX) ? "withCronApi" : "withApi";
      expect(rest, `${method} in ${file} must use ${expected}`).toMatch(new RegExp(`=\\s*${expected}\\b`));
    }
  });

  it("every authenticated endpoint names a permission, or is listed with a reason", () => {
    expect(exports.length).toBeGreaterThan(50);
    const missing = exports.filter((e) => !/\bpermission\s*:/.test(e.options) && !NO_ROUTE_PERMISSION[e.key]).map((e) => e.key);
    expect(missing, "add { permission } to withApi, or document the exception in NO_ROUTE_PERMISSION").toEqual([]);
  });

  it("the exception list has no stale entries", () => {
    const known = new Set(exports.filter((e) => !/\bpermission\s*:/.test(e.options)).map((e) => e.key));
    expect(Object.keys(NO_ROUTE_PERMISSION).filter((key) => !known.has(key))).toEqual([]);
  });
});
