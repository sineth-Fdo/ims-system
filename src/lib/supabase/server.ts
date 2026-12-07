import "server-only";
import { createServerClient } from "@supabase/ssr";
import { fetchWithTimeout } from "./fetch-timeout";
import { cookies } from "next/headers";
import { io } from "next/cache";

/**
 * Supabase client for Server Components and Route Handlers. It uses the *publishable* key
 * and the user's session cookies, so it acts as the signed-in user, never as an admin.
 * Create a new one per request (the library requires it), never at module level.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  // The auth client reads the clock (token expiry) as soon as it is created. With Partial
  // Prefetching, cookies() can resolve during a runtime prerender, where reading the time is
  // not allowed, so tell Next.js that request-time IO follows (it suspends in prerenders).
  await io();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { fetch: fetchWithTimeout(10_000) },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
          } catch {
            // Server Components cannot set cookies. That's fine: proxy.ts refreshes the session
            // cookie on every request, and Route Handlers (which can set cookies) handle login/logout.
          }
        },
      },
    },
  );
}
