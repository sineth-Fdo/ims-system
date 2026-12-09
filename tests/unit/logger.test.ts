import { afterEach, describe, expect, it, vi } from "vitest";
import { formatLogLine, logger, sanitize } from "@/lib/logger";
import { requestIdFrom } from "@/lib/context";

const parse = (line: string) => JSON.parse(line) as Record<string, unknown>;

describe("structured logger", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("writes one JSON object per line with level, time and event", () => {
    const entry = parse(formatLogLine("info", "cron.file_cleanup", { deleted: 3 }, new Date("2026-12-09T10:00:00Z")));
    expect(entry).toEqual({ level: "info", time: "2026-12-09T10:00:00.000Z", event: "cron.file_cleanup", deleted: 3 });
  });

  it("serializes errors (name, message, code, stack) instead of dropping them", () => {
    const error = Object.assign(new Error("boom"), { code: "P1001" });
    const entry = parse(formatLogLine("error", "api.error", { requestId: "req-12345678", error }));
    expect(entry.error).toMatchObject({ name: "Error", message: "boom", code: "P1001" });
    expect((entry.error as { stack: string }).stack).toContain("boom");
  });

  it("never writes secrets: credential-like keys and passwords inside URLs are redacted", () => {
    const out = sanitize({
      password: "hunter2",
      headers: { authorization: "Bearer abc", cookie: "sb=1", accept: "json" },
      SUPABASE_SECRET_KEY: "sk_live",
      note: "failed to connect to postgres://app:s3cret@db.example.com:6543/postgres",
    }) as Record<string, unknown>;
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/hunter2|Bearer abc|sb=1|sk_live|s3cret/);
    expect(out.headers).toMatchObject({ accept: "json", authorization: "[redacted]" });
    expect(out.note).toContain("postgres://[redacted]@db.example.com");
  });

  it("caps depth and long strings, and survives BigInt values", () => {
    const deep = { a: { b: { c: { d: { e: { f: 1 } } } } } };
    expect(JSON.stringify(sanitize(deep))).toContain("[truncated]");
    expect((sanitize("x".repeat(5000)) as string).length).toBeLessThan(2100);
    expect(parse(formatLogLine("info", "x", { n: BigInt(5) })).n).toBe("5");
  });

  it("routes levels to the matching console method and respects LOG_LEVEL", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("LOG_LEVEL", "info");
    logger.info("a.b");
    logger.error("c.d");
    logger.debug("hidden");
    expect(log).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(parse(error.mock.calls[0][0] as string).event).toBe("c.d");
  });
});

describe("request ids", () => {
  it("keeps a sane upstream id, falls back to Vercel's, and otherwise makes a UUID", () => {
    expect(requestIdFrom(new Headers({ "x-request-id": "abc-123_def.456" }))).toBe("abc-123_def.456");
    expect(requestIdFrom(new Headers({ "x-vercel-id": "bom1::iad1::k2x7c-1733740000000-1a2b3c" }))).toBe("bom1::iad1::k2x7c-1733740000000-1a2b3c");
    expect(requestIdFrom(new Headers())).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("ignores ids that could inject into logs or are absurdly long", () => {
    expect(requestIdFrom(new Headers({ "x-request-id": "evil level=error" }))).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFrom(new Headers({ "x-request-id": "a".repeat(500) }))).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFrom(new Headers({ "x-request-id": "<script>" }))).toMatch(/^[0-9a-f-]{36}$/);
  });
});
