import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders, supabaseOrigin } from "@/lib/security-headers";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";
const header = (list: { key: string; value: string }[], key: string) => list.find((h) => h.key === key)?.value;

describe("security headers", () => {
  const prod = { isDev: false, supabaseUrl: "https://abcd.supabase.co", upgradeInsecureRequests: true };

  it("allows the app and its Supabase project, and nothing else", () => {
    const csp = contentSecurityPolicy(prod);
    expect(directive(csp, "default-src")).toBe("default-src 'self'");
    expect(directive(csp, "img-src")).toContain("https://abcd.supabase.co");
    expect(directive(csp, "connect-src")).toBe("connect-src 'self' https://abcd.supabase.co");
    expect(directive(csp, "object-src")).toBe("object-src 'none'");
    expect(directive(csp, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(csp, "form-action")).toBe("form-action 'self'");
    expect(directive(csp, "base-uri")).toBe("base-uri 'self'");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("allows eval and the dev websocket only in development", () => {
    expect(directive(contentSecurityPolicy(prod), "script-src")).not.toContain("unsafe-eval");
    const dev = contentSecurityPolicy({ isDev: true, supabaseUrl: "http://127.0.0.1:54321" });
    expect(directive(dev, "script-src")).toContain("'unsafe-eval'");
    expect(directive(dev, "connect-src")).toBe("connect-src 'self' http://127.0.0.1:54321 ws: wss:");
    expect(dev).not.toContain("upgrade-insecure-requests");
  });

  it("uses the origin only (no path), with a safe fallback when the URL is missing or invalid", () => {
    expect(supabaseOrigin("https://abcd.supabase.co/storage/v1/")).toBe("https://abcd.supabase.co");
    expect(supabaseOrigin(undefined)).toBe("https://*.supabase.co");
    expect(supabaseOrigin("not a url")).toBe("https://*.supabase.co");
  });

  it("switches to report-only on request, keeping X-Frame-Options as the clickjacking guard", () => {
    const enforced = securityHeaders(prod);
    expect(header(enforced, "Content-Security-Policy")).toBeTruthy();
    const trial = securityHeaders({ ...prod, reportOnly: true });
    expect(header(trial, "Content-Security-Policy")).toBeUndefined();
    expect(header(trial, "Content-Security-Policy-Report-Only")).toBeTruthy();
    expect(header(trial, "X-Frame-Options")).toBe("DENY");
  });

  it("sends the standard hardening headers", () => {
    const list = securityHeaders(prod);
    expect(header(list, "X-Content-Type-Options")).toBe("nosniff");
    expect(header(list, "Strict-Transport-Security")).toMatch(/max-age=\d{8}/);
    expect(header(list, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(header(list, "Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(header(list, "Permissions-Policy")).toContain("camera=()");
    expect(new Set(list.map((h) => h.key)).size).toBe(list.length);
  });
});
