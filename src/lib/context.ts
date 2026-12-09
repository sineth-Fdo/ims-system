import type { AuthUser } from "@/lib/auth/session";

/** Request metadata recorded with audit entries. */
export type RequestMeta = {
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
};

/**
 * Everything a service needs to know about the caller. Services receive this explicitly
 * (never read cookies themselves), which keeps them testable and callable from both
 * Route Handlers and Server Components.
 */
export type ServiceContext = RequestMeta & { user: AuthUser };

/** Request ids we accept from upstream: short and plain, so they are safe in logs and audit rows. */
const REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * The id that ties a response, its log lines and its audit rows together. An upstream
 * x-request-id (a proxy or load balancer) is kept if it looks sane; on Vercel the platform's
 * x-vercel-id is used, so the same id appears in Vercel's request logs; otherwise a new UUID.
 */
export function requestIdFrom(headers: Headers): string {
  for (const name of ["x-request-id", "x-vercel-id"]) {
    const value = headers.get(name)?.trim();
    if (value && REQUEST_ID.test(value)) return value;
  }
  return crypto.randomUUID();
}

export function requestMetaFrom(headers: Headers): RequestMeta {
  // On Vercel, x-forwarded-for is set by the platform; the first entry is the client.
  const forwarded = headers.get("x-forwarded-for");
  const ipAddress = forwarded?.split(",")[0]?.trim() || headers.get("x-real-ip") || null;
  return {
    requestId: requestIdFrom(headers),
    ipAddress,
    userAgent: headers.get("user-agent")?.slice(0, 500) ?? null,
  };
}
