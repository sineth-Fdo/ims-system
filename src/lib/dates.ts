/**
 * Time handling. The database stores UTC (timestamptz). Business periods such as "today" or
 * "this month" are defined in the shop's timezone (setting `localization.timezone`, default
 * Asia/Colombo), so a sale at 00:30 local time counts for that local day.
 */
export const DEFAULT_TIMEZONE = "Asia/Colombo";

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function partsInZone(date: Date, timeZone: string): Parts {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const map: Record<string, number> = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== "literal") map[p.type] = Number(p.value);
  }
  return { year: map.year, month: map.month, day: map.day, hour: map.hour, minute: map.minute, second: map.second };
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const p = partsInZone(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The UTC instant at which local wall-clock time (y-m-d 00:00) begins in `timeZone`. */
export function zonedMidnight(year: number, month: number, day: number, timeZone = DEFAULT_TIMEZONE): Date {
  const guess = new Date(Date.UTC(year, month - 1, day));
  const offset = zoneOffsetMs(guess, timeZone);
  const result = new Date(guess.getTime() - offset);
  // Re-check once in case the offset differs at the corrected instant (DST transitions).
  const offset2 = zoneOffsetMs(result, timeZone);
  return offset2 === offset ? result : new Date(guess.getTime() - offset2);
}

export type DateRange = { start: Date; end: Date }; // [start, end)

export function dayRange(at: Date = new Date(), timeZone = DEFAULT_TIMEZONE): DateRange {
  const p = partsInZone(at, timeZone);
  const start = zonedMidnight(p.year, p.month, p.day, timeZone);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  const end = zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timeZone);
  return { start, end };
}

export function monthRange(at: Date = new Date(), timeZone = DEFAULT_TIMEZONE): DateRange {
  const p = partsInZone(at, timeZone);
  const start = zonedMidnight(p.year, p.month, 1, timeZone);
  const next = new Date(Date.UTC(p.year, p.month, 1));
  const end = zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, 1, timeZone);
  return { start, end };
}

/** Local calendar year, used for yearly document numbering (INV-2026-000001). */
export function localYear(at: Date = new Date(), timeZone = DEFAULT_TIMEZONE): number {
  return partsInZone(at, timeZone).year;
}

export function formatDateTime(date: Date | string, timeZone = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(date));
}

export function formatDate(date: Date | string, timeZone = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium" }).format(new Date(date));
}

// ── Calendar dates (no time of day) ─────────────────────────────────────────
// Invoice dates, due dates and payment dates are stored as Postgres `date`. Prisma returns them
// as a Date at 00:00 UTC, so they are formatted and compared in UTC, never in the shop timezone.

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as YYYY-MM-DD (2026-02-30 is not). */
export function isDateOnly(value: string): boolean {
  const m = DATE_ONLY.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** "2026-12-08" → the Date Prisma uses for a `date` column. */
export function parseDateOnly(value: string): Date {
  if (!isDateOnly(value)) throw new Error(`Not a date: ${value}`);
  return new Date(`${value}T00:00:00.000Z`);
}

/** A `date` column value (or YYYY-MM-DD) → "2026-12-08". */
export function toDateOnly(value: Date | string): string {
  return typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

/** Today's date in the shop's timezone, as YYYY-MM-DD. */
export function localDateString(at: Date = new Date(), timeZone = DEFAULT_TIMEZONE): string {
  const p = partsInZone(at, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function addDays(date: string, days: number): string {
  const d = parseDateOnly(date);
  d.setUTCDate(d.getUTCDate() + days);
  return toDateOnly(d);
}

/** "8 Dec 2026" for a `date` column value. */
export function formatDateOnly(value: Date | string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", dateStyle: "medium" }).format(parseDateOnly(toDateOnly(value)));
}

/**
 * "2026-12-08" → a Date at local midnight of that day, for a calendar widget (undefined when not a
 * date). Only the local getters are used to go back (`localToDateOnly`), so the browser's timezone
 * can never move the day.
 */
export function dateOnlyToLocal(value: string | undefined | null): Date | undefined {
  if (!value || !isDateOnly(value)) return undefined;
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** The day a calendar widget gave back (a local Date) → "2026-12-08". */
export function localToDateOnly(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The shop's today, the Monday that started this week and the 1st of this month (YYYY-MM-DD). */
export function shopPeriods(timeZone = DEFAULT_TIMEZONE, at: Date = new Date()) {
  const today = localDateString(at, timeZone);
  const weekday = parseDateOnly(today).getUTCDay(); // 0 = Sunday
  return { today, weekStart: addDays(today, -((weekday + 6) % 7)), monthStart: `${today.slice(0, 8)}01` };
}
