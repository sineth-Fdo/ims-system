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
const PUBLIC_API = new Set(["api/auth/login/route.ts", "api/auth/logout/route.ts", "api/auth/forgot-password/route.ts"]);
const CRON_PREFIX = "api/cron/";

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
});
