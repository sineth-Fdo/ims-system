import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { BusinessRuleError, RateLimitError } from "@/lib/errors";
import { resolvePermissions } from "@/lib/permissions";
import type { AuthUser } from "@/lib/auth/session";

// The wrapper's only dependency on the session: replace it with a controllable fake.
const getCurrentUser = vi.fn<() => Promise<AuthUser | null>>();
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: () => getCurrentUser() }));

// The write rate limit lives in Postgres; unit tests only check that the wrapper applies it.
const consumeRateLimit = vi.fn<(key: string, rule: { limit: number; windowSeconds: number }) => Promise<void>>();
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  consumeRateLimit: (key: string, rule: { limit: number; windowSeconds: number }) => consumeRateLimit(key, rule),
}));

const { withApi, withCronApi, parseBody, created } = await import("@/lib/api/handler");

const cashier: AuthUser = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "c@shop.lk",
  fullName: "Cashier",
  roleId: "22222222-2222-4222-8222-222222222222",
  roleKey: "cashier",
  roleName: "Cashier",
  permissions: resolvePermissions("cashier", ["sales.create"]),
};

const route = { params: Promise.resolve({}) };

function req(method: string, body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("http://shop.local/api/test", {
    method,
    headers: { host: "shop.local", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function json(res: Response) {
  return (await res.json()) as { data?: unknown; error?: { code: string; message: string; details?: Record<string, unknown> } };
}

beforeEach(() => {
  getCurrentUser.mockReset();
  consumeRateLimit.mockReset();
  consumeRateLimit.mockResolvedValue(undefined);
});

describe("withApi", () => {
  const schema = z.object({ qty: z.number().int().positive() });
  const handler = withApi({ permission: "sales.create" }, async ({ req }) => {
    const body = await parseBody(req, schema);
    return created({ qty: body.qty, price: new Prisma.Decimal("1500.50"), id: BigInt(42) });
  });

  it("401 when there is no valid, active user", async () => {
    getCurrentUser.mockResolvedValue(null);
    const res = await handler(req("POST", { qty: 1 }), route);
    expect(res.status).toBe(401);
    expect((await json(res)).error?.code).toBe("UNAUTHORIZED");
  });

  it("403 when the user lacks the permission (checked on the server)", async () => {
    getCurrentUser.mockResolvedValue({ ...cashier, permissions: resolvePermissions("cashier", []) });
    const res = await handler(req("POST", { qty: 1 }), route);
    expect(res.status).toBe(403);
    expect((await json(res)).error?.details).toEqual({ permission: "sales.create" });
  });

  it("422 with per-field messages for invalid input", async () => {
    getCurrentUser.mockResolvedValue(cashier);
    const res = await handler(req("POST", { qty: -3 }), route);
    expect(res.status).toBe(422);
    const body = await json(res);
    expect(body.error?.code).toBe("VALIDATION_ERROR");
    expect((body.error?.details?.fieldErrors as Record<string, string[]>).qty).toBeDefined();
  });

  it("415 for non-JSON bodies and 400 for malformed JSON", async () => {
    getCurrentUser.mockResolvedValue(cashier);
    const text = new NextRequest("http://shop.local/api/test", {
      method: "POST",
      headers: { host: "shop.local", "content-type": "text/plain" },
      body: "qty=1",
    });
    expect((await handler(text, route)).status).toBe(415);
    expect((await handler(req("POST", "{not json"), route)).status).toBe(400);
  });

  it("rejects cross-site state-changing requests (CSRF defence)", async () => {
    getCurrentUser.mockResolvedValue(cashier);
    const res = await handler(req("POST", { qty: 1 }, { origin: "https://evil.example" }), route);
    expect(res.status).toBe(403);
    const ok = await handler(req("POST", { qty: 1 }, { origin: "http://shop.local" }), route);
    expect(ok.status).toBe(201);
  });

  it("rate-limits state-changing requests per user (reads are not limited)", async () => {
    getCurrentUser.mockResolvedValue(cashier);
    const read = withApi({}, async () => ({ ok: true }));
    expect((await read(req("GET"), route)).status).toBe(200);
    expect(consumeRateLimit).not.toHaveBeenCalled();

    expect((await handler(req("POST", { qty: 1 }), route)).status).toBe(201);
    expect(consumeRateLimit).toHaveBeenCalledWith(`api-write:${cashier.id}`, { limit: 600, windowSeconds: 300 });

    consumeRateLimit.mockRejectedValueOnce(new RateLimitError(42));
    const limited = await handler(req("POST", { qty: 1 }), route);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("42");
    expect((await json(limited)).error?.code).toBe("RATE_LIMITED");
  });

  it("never spends the write limit on signed-out or forbidden callers", async () => {
    getCurrentUser.mockResolvedValue(null);
    expect((await handler(req("POST", { qty: 1 }), route)).status).toBe(401);
    getCurrentUser.mockResolvedValue({ ...cashier, permissions: resolvePermissions("cashier", []) });
    expect((await handler(req("POST", { qty: 1 }), route)).status).toBe(403);
    expect(consumeRateLimit).not.toHaveBeenCalled();
  });

  it("serializes Decimal and BigInt as strings (never floats) with status 201", async () => {
    getCurrentUser.mockResolvedValue(cashier);
    const res = await handler(req("POST", { qty: 2 }), route);
    expect(res.status).toBe(201);
    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await json(res)).data).toEqual({ qty: 2, price: "1500.5", id: "42" });
  });

  it("maps business rule errors and unique-constraint violations", async () => {
    getCurrentUser.mockResolvedValue(cashier);
    const rule = withApi({}, async () => {
      throw new BusinessRuleError("LAST_OWNER", "Only owner");
    });
    const r1 = await rule(req("GET"), route);
    expect(r1.status).toBe(422);
    expect((await json(r1)).error?.code).toBe("LAST_OWNER");

    const dup = withApi({}, async () => {
      throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "7" });
    });
    const r2 = await dup(req("GET"), route);
    expect(r2.status).toBe(409);
    expect((await json(r2)).error?.code).toBe("DUPLICATE");
  });

  it("hides internal error details behind a generic 500", async () => {
    getCurrentUser.mockResolvedValue(cashier);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = withApi({}, async () => {
      throw new Error("connection string postgres://secret@db");
    });
    const res = await boom(req("GET"), route);
    const body = await json(res);
    expect(res.status).toBe(500);
    expect(body.error?.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(body)).not.toContain("secret");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("answers 503 with Retry-After when the database is unreachable, and 409 on a deadlock", async () => {
    getCurrentUser.mockResolvedValue(cashier);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = withApi({}, async () => {
      throw new Prisma.PrismaClientKnownRequestError("Can't reach database server", { code: "P1001", clientVersion: "7" });
    });
    const r1 = await down(req("GET"), route);
    expect(r1.status).toBe(503);
    expect(r1.headers.get("retry-after")).toBe("5");
    expect((await json(r1)).error?.code).toBe("SERVICE_UNAVAILABLE");

    const deadlock = withApi({}, async () => {
      throw new Prisma.PrismaClientKnownRequestError("Raw query failed", {
        code: "P2010",
        clientVersion: "7",
        meta: { driverAdapterError: { cause: { kind: "TransactionWriteConflict", originalCode: "40P01" } } },
      });
    });
    const r2 = await deadlock(req("GET"), route);
    expect(r2.status).toBe(409);
    expect((await json(r2)).error?.code).toBe("WRITE_CONFLICT");
    spy.mockRestore();
  });
});

describe("withCronApi", () => {
  const job = withCronApi(async () => ({ ran: true }));
  const cronReq = (auth?: string) =>
    new NextRequest("http://shop.local/api/cron/x", { headers: auth ? { authorization: auth } : {} });

  it("refuses to run when CRON_SECRET is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await job(cronReq("Bearer anything"))).status).toBe(503);
    spy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("runs only with the exact bearer secret", async () => {
    vi.stubEnv("CRON_SECRET", "a-long-random-cron-secret");
    expect((await job(cronReq())).status).toBe(401);
    expect((await job(cronReq("Bearer a-long-random-cron-secreX"))).status).toBe(401);
    const ok = await job(cronReq("Bearer a-long-random-cron-secret"));
    expect(ok.status).toBe(200);
    expect((await json(ok)).data).toEqual({ ran: true });
    vi.unstubAllEnvs();
  });
});
