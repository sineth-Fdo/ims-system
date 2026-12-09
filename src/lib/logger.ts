/**
 * Structured server logs: one JSON object per line, which Vercel's log viewer (and any log drain)
 * can filter by field. Every entry has a level, a time and a dotted event name; API errors also
 * carry the request id the user sees in the error message, so a support question
 * ("it failed, reference 3f2a…") leads straight to the log line and the audit rows.
 *
 * Secrets never reach the logs: keys that look like credentials are replaced with "[redacted]",
 * and errors are reduced to name, message, code and stack (no request bodies, no connection
 * strings from error metadata).
 *
 * No "server-only" import, because src/instrumentation.ts uses it too; nothing in the browser does.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const SENSITIVE = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|service[-_]?role|connection[-_]?string|database[-_]?url/i;
const MAX_DEPTH = 4;
const MAX_STRING = 2_000;

function minLevel(): number {
  const configured = process.env.LOG_LEVEL?.trim().toLowerCase() as LogLevel | undefined;
  if (configured && configured in LEVELS) return LEVELS[configured];
  return process.env.NODE_ENV === "test" ? LEVELS.warn : LEVELS.info;
}

/** Error → a plain object that serializes (Error's own properties are not enumerable). */
export function serializeError(error: unknown): LogFields {
  if (error instanceof Error) {
    const out: LogFields = { name: error.name, message: truncate(error.message) };
    const extra = error as Error & { code?: unknown; digest?: unknown; status?: unknown; cause?: unknown };
    if (typeof extra.code === "string" || typeof extra.code === "number") out.code = extra.code;
    if (typeof extra.digest === "string") out.digest = extra.digest;
    if (typeof extra.status === "number") out.status = extra.status;
    if (error.stack) out.stack = truncate(error.stack);
    if (extra.cause !== undefined) out.cause = extra.cause instanceof Error ? serializeError(extra.cause) : sanitize(extra.cause, 1);
    return out;
  }
  return { message: truncate(String(error)) };
}

/** Cap the length and blank out credentials embedded in URLs (postgres://user:password@host). */
function truncate(value: string): string {
  const clean = value.replace(/(\w+:\/\/)[^\s/:@]+:[^\s@]+@/g, "$1[redacted]@");
  return clean.length > MAX_STRING ? `${clean.slice(0, MAX_STRING)}…` : clean;
}

/** Copy a value for logging: redact secret-looking keys, cap depth and string length. */
export function sanitize(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return truncate(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object") return value;
  if (value instanceof Error) return serializeError(value);
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitize(v, depth + 1));
  const out: LogFields = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = SENSITIVE.test(key) ? "[redacted]" : sanitize(v, depth + 1);
  }
  return out;
}

export function formatLogLine(level: LogLevel, event: string, fields: LogFields = {}, now = new Date()): string {
  const { error, ...rest } = fields;
  const entry: LogFields = { level, time: now.toISOString(), event, ...(sanitize(rest) as LogFields) };
  if (error !== undefined) entry.error = serializeError(error);
  try {
    return JSON.stringify(entry);
  } catch {
    return JSON.stringify({ level, time: entry.time, event, note: "fields could not be serialized" });
  }
}

function write(level: LogLevel, event: string, fields?: LogFields) {
  if (LEVELS[level] < minLevel()) return;
  const line = formatLogLine(level, event, fields);
  // The matching console method lets Vercel colour and filter entries by level.
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (event: string, fields?: LogFields) => write("debug", event, fields),
  info: (event: string, fields?: LogFields) => write("info", event, fields),
  warn: (event: string, fields?: LogFields) => write("warn", event, fields),
  error: (event: string, fields?: LogFields) => write("error", event, fields),
};
