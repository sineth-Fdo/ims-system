import "server-only";
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { getCurrentUser } from "@/lib/auth/session";
import { requestMetaFrom, type RequestMeta, type ServiceContext } from "@/lib/context";
import { classifyDbError } from "@/lib/db-errors";
import { AppError, ForbiddenError, UnauthorizedError, zodToValidationError } from "@/lib/errors";
import { requirePermission, type PermissionKey } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";

/**
 * Every Route Handler is wrapped with withApi (authenticated) or withPublicApi (login, reset).
 * The wrapper guarantees, for every endpoint:
 *   * a verified, active user (401 otherwise)
 *   * an optional coarse permission check (403); services still check fine-grained rules
 *   * a same-origin check on state-changing requests (CSRF defence in depth)
 *   * a per-user rate limit on state-changing requests (RATE_LIMITS.apiWrites)
 *   * one JSON error shape, { error: { code, message, details? } }, with no stack traces
 *   * an x-request-id header that matches the server logs and audit entries
 */

type RouteParams = Record<string, string | string[] | undefined>;
type RouteContextArg<P> = { params: Promise<P> };

export type ApiArgs<P> = { req: NextRequest; ctx: ServiceContext; params: P };
export type PublicApiArgs<P> = { req: NextRequest; meta: RequestMeta; params: P };

type ApiOptions = { permission?: PermissionKey };

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function withApi<P extends RouteParams = RouteParams>(
  options: ApiOptions,
  handler: (args: ApiArgs<P>) => Promise<unknown>,
) {
  return async (req: NextRequest, route: RouteContextArg<P>): Promise<Response> => {
    const meta = requestMetaFrom(req.headers);
    let userId: string | undefined;
    try {
      assertSameOrigin(req);
      const user = await getCurrentUser();
      if (!user) throw new UnauthorizedError();
      userId = user.id;
      if (options.permission) requirePermission(user, options.permission);
      if (MUTATING.has(req.method)) await consumeRateLimit(`api-write:${user.id}`, RATE_LIMITS.apiWrites);
      const params = route?.params ? await route.params : ({} as P);
      const result = await handler({ req, ctx: { ...meta, user }, params });
      return toResponse(result, meta);
    } catch (error) {
      return errorResponse(error, meta, { req, userId });
    }
  };
}

export function withPublicApi<P extends RouteParams = RouteParams>(handler: (args: PublicApiArgs<P>) => Promise<unknown>) {
  return async (req: NextRequest, route: RouteContextArg<P>): Promise<Response> => {
    const meta = requestMetaFrom(req.headers);
    try {
      assertSameOrigin(req);
      const params = route?.params ? await route.params : ({} as P);
      return toResponse(await handler({ req, meta, params }), meta);
    } catch (error) {
      return errorResponse(error, meta, { req });
    }
  };
}

/**
 * Scheduled jobs (Vercel Cron). Vercel calls the path with `Authorization: Bearer <CRON_SECRET>`;
 * anything else gets 401. If CRON_SECRET is not configured, the job refuses to run at all.
 */
export function withCronApi(handler: (args: { req: NextRequest; meta: RequestMeta }) => Promise<unknown>) {
  return async (req: NextRequest): Promise<Response> => {
    const meta = requestMetaFrom(req.headers);
    try {
      assertCronSecret(req);
      return toResponse(await handler({ req, meta }), meta);
    } catch (error) {
      return errorResponse(error, meta, { req });
    }
  };
}

function assertCronSecret(req: NextRequest): void {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    throw new AppError(503, "CRON_NOT_CONFIGURED", "Scheduled jobs are disabled: CRON_SECRET is not set (at least 16 characters).");
  }
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  // Constant-time comparison, so response timing doesn't reveal how much of the secret matched.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedError();
}

/** Return this from a handler to choose the status code (e.g. 201 Created). */
export class ApiResult<T> {
  constructor(
    public readonly data: T,
    public readonly status = 200,
  ) {}
}
export const created = <T>(data: T) => new ApiResult(data, 201);

function toResponse(result: unknown, meta: RequestMeta): Response {
  if (result instanceof Response) {
    result.headers.set("x-request-id", meta.requestId);
    return result;
  }
  const { data, status } = result instanceof ApiResult ? result : new ApiResult(result ?? null);
  return Response.json(
    { data: serialize(data) },
    { status, headers: { "x-request-id": meta.requestId, "cache-control": "no-store" } },
  );
}

/** JSON-safe conversion: Prisma Decimal → string (never float), BigInt → string, Date → ISO. */
export function serialize(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Prisma.Decimal.isDecimal(value)) return (value as { toString(): string }).toString();
  if (Array.isArray(value)) return value.map(serialize);
  if (value instanceof Set) return [...value].map(serialize);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = serialize(v);
    return out;
  }
  return value;
}

/**
 * The JSON error response, logged when it matters: every 5xx as an error (with the original
 * exception), and 429s as warnings (repeated ones point at a script or a stolen session).
 * Expected outcomes (validation, permission, not found) are not logged; they are normal use.
 */
export function errorResponse(error: unknown, meta: RequestMeta, request?: { req: Pick<NextRequest, "method" | "nextUrl">; userId?: string }): Response {
  const appError = toAppError(error);
  const where = request ? { method: request.req.method, path: request.req.nextUrl.pathname, userId: request.userId } : {};
  if (appError.status >= 500) {
    logger.error("api.error", { requestId: meta.requestId, status: appError.status, code: appError.code, ...where, error });
  } else if (appError.status === 429) {
    logger.warn("api.rate_limited", { requestId: meta.requestId, ...where, ip: meta.ipAddress });
  }
  const headers: Record<string, string> = { "x-request-id": meta.requestId, "cache-control": "no-store" };
  if (appError.details?.retryAfterSeconds) {
    headers["retry-after"] = String(appError.details.retryAfterSeconds);
  }
  return Response.json(
    { error: { code: appError.code, message: appError.message, details: appError.details, requestId: meta.requestId } },
    { status: appError.status, headers },
  );
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof z.ZodError) return zodToValidationError(error);
  switch (classifyDbError(error)) {
    case "unavailable":
      return new AppError(503, "SERVICE_UNAVAILABLE", "The database is busy or unreachable right now. Nothing was saved. Please try again in a moment.", {
        retryAfterSeconds: 5,
      });
    case "write_conflict":
      return new AppError(409, "WRITE_CONFLICT", "Someone else changed the same records at the same time. Nothing was saved. Please try again.");
    case "negative_stock":
      return new AppError(422, "INSUFFICIENT_STOCK", "There is not enough stock for this change. Nothing was saved.");
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    switch (error.code) {
      case "P2002": {
        const target = (error.meta as { target?: unknown; driverAdapterError?: unknown } | undefined)?.target;
        return new AppError(409, "DUPLICATE", "A record with the same unique value already exists.", {
          fields: Array.isArray(target) ? target : undefined,
        });
      }
      case "P2025":
        return new AppError(404, "NOT_FOUND", "Record not found.");
      case "P2003":
        return new AppError(409, "IN_USE", "This record is referenced by other records and cannot be changed this way.");
    }
  }
  return new AppError(500, "INTERNAL_ERROR", "Something went wrong. Please try again or contact the administrator.");
}

/** Parse and validate a JSON body. Values the client sent are untrusted until they pass the schema. */
export async function parseBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Expected a JSON request body.");
  }
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    throw new AppError(400, "INVALID_JSON", "The request body is not valid JSON.");
  }
  const result = schema.safeParse(json);
  if (!result.success) throw zodToValidationError(result.error);
  return result.data;
}

/** Parse and validate URL query parameters (all values arrive as strings). */
export function parseQuery<S extends z.ZodType>(req: NextRequest, schema: S): z.infer<S> {
  const result = schema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!result.success) throw zodToValidationError(result.error);
  return result.data;
}

/**
 * Reject cross-site state-changing requests. SameSite=Lax cookies already stop most CSRF;
 * this is a second layer. Browsers always send Origin on cross-origin POSTs.
 */
function assertSameOrigin(req: NextRequest): void {
  if (!MUTATING.has(req.method)) return;
  const origin = req.headers.get("origin");
  if (!origin) return; // non-browser clients; they carry no ambient cookies
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new ForbiddenError("Invalid request origin.");
  }
  if (!host || originHost !== host) throw new ForbiddenError("Cross-site requests are not allowed.");
}
