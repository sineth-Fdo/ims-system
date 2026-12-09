import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Permission audit, at run time: load every API route module and call every exported method as a
 * signed-out visitor. Everything except the explicitly public auth endpoints must answer 401
 * before doing any work, and the scheduled jobs must answer 401 without the cron secret.
 * route-guards.test.ts checks the same thing statically (the wrapper and its permission option).
 */
const getCurrentUser = vi.fn(async () => null);
vi.mock("@/lib/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/session")>()),
  getCurrentUser: () => getCurrentUser(),
}));

// Nothing below may reach the database or Supabase; fail loudly if a route tries.
const consumeRateLimit = vi.fn(async () => {
  throw new Error("rate limit reached before the auth check");
});
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  consumeRateLimit: () => consumeRateLimit(),
}));

const API_DIR = path.resolve(import.meta.dirname, "../../src/app/api");
const PUBLIC = new Set(["auth/login/route.ts", "auth/logout/route.ts", "auth/forgot-password/route.ts", "health/route.ts"]);
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

/** Fill dynamic segments ([id], [group], [...slug]) with plausible values. */
function urlFor(file: string): string {
  const route = path
    .relative(API_DIR, path.dirname(file))
    .split(path.sep)
    .map((seg) => (seg.startsWith("[") ? "00000000-0000-4000-8000-000000000000" : seg))
    .join("/");
  return `http://shop.local/api/${route}`;
}

function paramsFor(file: string): Record<string, string> {
  const names = [...path.relative(API_DIR, file).matchAll(/\[(?:\.\.\.)?([^\]]+)\]/g)].map((m) => m[1]);
  return Object.fromEntries(names.map((n) => [n, "00000000-0000-4000-8000-000000000000"]));
}

const files = routeFiles(API_DIR).filter((f) => !PUBLIC.has(path.relative(API_DIR, f).split(path.sep).join("/")));

beforeAll(() => {
  vi.stubEnv("CRON_SECRET", "a-long-random-cron-secret-for-tests");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

describe("signed-out access to the API", () => {
  it("covers the route modules", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it.each(files.map((f) => [path.relative(API_DIR, f), f]))("%s answers 401", async (_name, file) => {
    const mod = (await import(pathToFileURL(file).href)) as Partial<Record<(typeof METHODS)[number], unknown>>;
    const handlers = METHODS.filter((m) => typeof mod[m] === "function");
    expect(handlers.length).toBeGreaterThan(0);

    for (const method of handlers) {
      const handler = mod[method] as (req: NextRequest, route: { params: Promise<unknown> }) => Promise<Response>;
      const req = new NextRequest(urlFor(file), {
        method,
        headers: { host: "shop.local", "content-type": "application/json" },
        body: method === "GET" ? undefined : "{}",
      });
      const res = await handler(req, { params: Promise.resolve(paramsFor(file)) });
      expect(res.status, `${method} ${path.relative(API_DIR, file)}`).toBe(401);
      const body = (await res.json()) as { error?: { code?: string } };
      expect(body.error?.code).toBe("UNAUTHORIZED");
    }
  });

  it("never touched the rate limiter (auth runs first)", () => {
    expect(consumeRateLimit).not.toHaveBeenCalled();
  });
});
