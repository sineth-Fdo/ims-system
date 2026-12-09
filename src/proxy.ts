import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

/**
 * Next.js 16 Proxy (formerly Middleware). Runs before every matched request to:
 *   1. refresh the Supabase session cookie (Server Components can't write cookies)
 *   2. optimistically send signed-out visitors to /login
 *
 * This is a convenience, not security. Every page and API route verifies the user again
 * through the data access layer (lib/auth/session.ts), and services check permissions.
 */
const PUBLIC_PATHS = ["/login", "/forgot-password", "/auth/confirm"];

export async function proxy(request: NextRequest) {
  const { response, isAuthenticated } = await updateSession(request);
  const { pathname, search } = request.nextUrl;

  // API routes answer 401 themselves (JSON), so never redirect them.
  if (pathname.startsWith("/api/")) return response;

  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  if (!isAuthenticated && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return withCookies(NextResponse.redirect(url), response);
  }

  if (isAuthenticated && pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return withCookies(NextResponse.redirect(url), response);
  }

  return response;
}

/** Keep refreshed session cookies (and their no-cache headers) when redirecting. */
function withCookies(target: NextResponse, source: NextResponse) {
  for (const cookie of source.cookies.getAll()) target.cookies.set(cookie);
  const cacheControl = source.headers.get("cache-control");
  if (cacheControl) target.headers.set("cache-control", cacheControl);
  return target;
}

export const config = {
  // Everything except static assets, image optimization and the uptime check (no session needed).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/health$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
