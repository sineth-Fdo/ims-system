/**
 * HTTP security headers for every response, applied from next.config.ts (so no "server-only"
 * and no "@/" imports here: the config file loads this module directly).
 *
 * Content-Security-Policy without nonces. Nonces need every page to render per request, which
 * Partial Prerendering (cacheComponents) rules out, so inline scripts are allowed by
 * 'unsafe-inline' as the Next.js guide recommends for this setup. The policy still blocks the
 * things that matter for this app: scripts, frames, fonts and connections from any other origin,
 * plugins (<object>), <base> hijacking, form posts to other sites, and being framed (clickjacking).
 *
 * The browser talks to exactly one other origin, Supabase: product and logo images are served
 * from public Storage URLs, and uploads PUT straight to a signed Storage URL.
 */
export type SecurityHeaderOptions = {
  /** next dev: React needs eval for debugging, and Fast Refresh uses a websocket. */
  isDev: boolean;
  /** NEXT_PUBLIC_SUPABASE_URL. Without it, any *.supabase.co project is allowed. */
  supabaseUrl?: string;
  /** Send Content-Security-Policy-Report-Only instead, to trial a policy change safely. */
  reportOnly?: boolean;
  /** Ask browsers to upgrade http:// sub-resources. Only on real HTTPS deployments (Vercel). */
  upgradeInsecureRequests?: boolean;
};

export type Header = { key: string; value: string };

export function supabaseOrigin(url: string | undefined): string {
  if (url) {
    try {
      return new URL(url).origin;
    } catch {
      // fall through to the wildcard
    }
  }
  return "https://*.supabase.co";
}

export function contentSecurityPolicy(options: SecurityHeaderOptions): string {
  const supabase = supabaseOrigin(options.supabaseUrl);
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(options.isDev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    // blob: and data: cover image previews made in the browser before upload.
    "img-src": ["'self'", "blob:", "data:", supabase],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", supabase, ...(options.isDev ? ["ws:", "wss:"] : [])],
    "media-src": ["'self'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "frame-src": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (options.upgradeInsecureRequests) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

export function securityHeaders(options: SecurityHeaderOptions): Header[] {
  return [
    {
      key: options.reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy",
      value: contentSecurityPolicy(options),
    },
    // Older browsers ignore frame-ancestors; this covers them (and report-only mode).
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
    // Pages opened from this app (receipts) stay in the same browsing group; other sites' windows don't.
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    // Other sites may not embed this app's responses (images, JSON) in their pages.
    { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
    { key: "X-DNS-Prefetch-Control", value: "off" },
  ];
}
