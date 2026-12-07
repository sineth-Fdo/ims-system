import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/lib/env";
import { fetchWithTimeout } from "./fetch-timeout";

/**
 * Admin client using the SECRET key. It bypasses all Supabase security, so:
 *   * import it only from services, after a permission check
 *   * never return its results to the browser unfiltered
 *   * never call it from Client Components (`server-only` enforces this at build time)
 */
let adminClient: SupabaseClient | undefined;

export function supabaseAdmin(): SupabaseClient {
  if (!adminClient) {
    const env = serverEnv();
    adminClient = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: fetchWithTimeout() },
    });
  }
  return adminClient;
}
