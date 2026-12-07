/**
 * fetch with a deadline, for every Supabase client. Without one, a slow or unreachable
 * Supabase would hold the request (and its serverless instance) until the platform kills it.
 * A caller's own abort signal still works alongside the deadline.
 */
export const SUPABASE_TIMEOUT_MS = 15_000;

export function fetchWithTimeout(timeoutMs = SUPABASE_TIMEOUT_MS): typeof fetch {
  return (input, init) => {
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
    return fetch(input, { ...init, signal });
  };
}

/** True when a Supabase call failed because it timed out or the network dropped (worth retrying later). */
export function isUpstreamUnavailable(error: unknown): boolean {
  const e = error as { name?: string; message?: string; originalError?: unknown; cause?: unknown } | null;
  if (!e || typeof e !== "object") return false;
  if (/TimeoutError|AbortError/.test(e.name ?? "") || /timed? ?out|aborted|fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND/i.test(e.message ?? "")) {
    return true;
  }
  if (e.originalError) return isUpstreamUnavailable(e.originalError);
  if (e.cause) return isUpstreamUnavailable(e.cause);
  return false;
}
