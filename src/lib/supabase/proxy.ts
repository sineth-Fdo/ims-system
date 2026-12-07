import { createServerClient } from "@supabase/ssr";
import { fetchWithTimeout } from "./fetch-timeout";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Called from src/proxy.ts on every page request. It:
 *   1. refreshes the Supabase session (rotating the access token cookie when it is close to
 *      expiry), which Server Components cannot do themselves because they can't set cookies
 *   2. returns whether a valid session exists, for an *optimistic* redirect to /login
 *
 * This is NOT authorization. Real checks (active user, role, permissions) happen in the
 * data access layer (lib/auth/session.ts) and in services.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { fetch: fetchWithTimeout(10_000) },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
          // Responses that set auth cookies must never be cached by a CDN.
          for (const [key, value] of Object.entries(headers ?? {})) response.headers.set(key, value);
        },
      },
    },
  );

  // Do not put code between createServerClient and getClaims(): getClaims() triggers the refresh.
  const { data } = await supabase.auth.getClaims();
  const isAuthenticated = !!data?.claims?.sub;

  return { response, isAuthenticated };
}
