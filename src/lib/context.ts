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

export function requestMetaFrom(headers: Headers): RequestMeta {
  // On Vercel, x-forwarded-for is set by the platform; the first entry is the client.
  const forwarded = headers.get("x-forwarded-for");
  const ipAddress = forwarded?.split(",")[0]?.trim() || headers.get("x-real-ip") || null;
  return {
    requestId: headers.get("x-request-id") ?? crypto.randomUUID(),
    ipAddress,
    userAgent: headers.get("user-agent")?.slice(0, 500) ?? null,
  };
}
