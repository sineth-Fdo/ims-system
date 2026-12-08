import { addDays, formatDateOnly, isDateOnly, parseDateOnly, toDateOnly, zonedMidnight } from "@/lib/dates";

/**
 * Report periods (BUSINESS_RULES RPT-05). A period is two calendar days in the shop's timezone,
 * both inclusive, written YYYY-MM-DD. The server turns them into UTC instants with the shop's
 * timezone; nothing here depends on the browser's clock or zone.
 */
export type Period = { from: string; to: string };

export const GROUPINGS = ["day", "week", "month"] as const;
export type Grouping = (typeof GROUPINGS)[number];
export const GROUPING_LABELS: Record<Grouping, string> = { day: "By day", week: "By week", month: "By month" };

/** The longest period a report covers (5 years); longer requests are shortened from the start. */
export const MAX_PERIOD_DAYS = 1827;
/** The most points one trend shows; a finer grouping that needs more is coarsened. */
const MAX_BUCKETS = 400;

export const PERIOD_PRESETS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "this_week", label: "This week" },
  { key: "last_week", label: "Last week" },
  { key: "last_7", label: "Last 7 days" },
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "last_30", label: "Last 30 days" },
  { key: "last_90", label: "Last 90 days" },
  { key: "this_year", label: "This year" },
  { key: "last_year", label: "Last year" },
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number]["key"];

const weekday = (date: string) => (parseDateOnly(date).getUTCDay() + 6) % 7; // Monday = 0
const monthStart = (date: string) => `${date.slice(0, 8)}01`;
const yearStart = (date: string) => `${date.slice(0, 4)}-01-01`;

/** The first day of the next month. */
function nextMonth(date: string): string {
  const d = parseDateOnly(monthStart(date));
  d.setUTCMonth(d.getUTCMonth() + 1);
  return toDateOnly(d);
}

/** Days from `from` to `to`, both counted (1 for a single day). */
export function periodDays({ from, to }: Period): number {
  return Math.round((parseDateOnly(to).getTime() - parseDateOnly(from).getTime()) / 86_400_000) + 1;
}

/** A preset relative to the shop's `today` (YYYY-MM-DD). Weeks start on Monday. */
export function presetPeriod(preset: PeriodPreset, today: string): Period {
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const d = addDays(today, -1);
      return { from: d, to: d };
    }
    case "this_week":
      return { from: addDays(today, -weekday(today)), to: today };
    case "last_week": {
      const start = addDays(today, -weekday(today) - 7);
      return { from: start, to: addDays(start, 6) };
    }
    case "last_7":
      return { from: addDays(today, -6), to: today };
    case "this_month":
      return { from: monthStart(today), to: today };
    case "last_month": {
      const end = addDays(monthStart(today), -1);
      return { from: monthStart(end), to: end };
    }
    case "last_30":
      return { from: addDays(today, -29), to: today };
    case "last_90":
      return { from: addDays(today, -89), to: today };
    case "this_year":
      return { from: yearStart(today), to: today };
    case "last_year": {
      const year = Number(today.slice(0, 4)) - 1;
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    }
  }
}

/** Which preset a period is, if any (to highlight it in the picker). */
export function matchPreset(period: Period, today: string): PeriodPreset | null {
  for (const p of PERIOD_PRESETS) {
    const candidate = presetPeriod(p.key, today);
    if (candidate.from === period.from && candidate.to === period.to) return p.key;
  }
  return null;
}

/**
 * The period a report runs for: the requested days, or this month by default. Swapped if given
 * backwards; a missing end is today; longer than MAX_PERIOD_DAYS keeps the most recent part.
 */
export function resolvePeriod(input: { from?: string | null; to?: string | null }, today: string): Period & { shortened: boolean } {
  const valid = (v?: string | null) => (v && isDateOnly(v) ? v : null);
  let from = valid(input.from);
  let to = valid(input.to);
  if (!from && !to) return { ...presetPeriod("this_month", today), shortened: false };
  to ??= from! > today ? from! : today;
  from ??= monthStart(to);
  if (from > to) [from, to] = [to, from];
  if (periodDays({ from, to }) > MAX_PERIOD_DAYS) return { from: addDays(to, -(MAX_PERIOD_DAYS - 1)), to, shortened: true };
  return { from, to, shortened: false };
}

/** The same number of days just before this period (to compare with). */
export function previousPeriod(period: Period): Period {
  const days = periodDays(period);
  return { from: addDays(period.from, -days), to: addDays(period.from, -1) };
}

/** A sensible grouping for a period: daily up to two months, weekly up to six, then monthly. */
export function defaultGrouping(period: Period): Grouping {
  const days = periodDays(period);
  return days <= 62 ? "day" : days <= 183 ? "week" : "month";
}

/** The requested grouping, coarsened when it would give more than MAX_BUCKETS points. */
export function effectiveGrouping(period: Period, requested?: Grouping | null): Grouping {
  const wanted = requested ?? defaultGrouping(period);
  const days = periodDays(period);
  if (wanted === "day" && days > MAX_BUCKETS) return days / 7 > MAX_BUCKETS ? "month" : "week";
  if (wanted === "week" && days / 7 > MAX_BUCKETS) return "month";
  return wanted;
}

/** The start day of the bucket a date falls in (Monday for weeks, the 1st for months). */
export function bucketStart(date: string, grouping: Grouping): string {
  if (grouping === "day") return date;
  if (grouping === "week") return addDays(date, -weekday(date));
  return monthStart(date);
}

/** The last day of the bucket starting at `key`. */
export function bucketEnd(key: string, grouping: Grouping): string {
  if (grouping === "day") return key;
  if (grouping === "week") return addDays(key, 6);
  return addDays(nextMonth(key), -1);
}

/** Every bucket a period touches, in order, so days without sales still show (as zero). */
export function periodBuckets(period: Period, grouping: Grouping): string[] {
  const out: string[] = [];
  let key = bucketStart(period.from, grouping);
  while (key <= period.to) {
    out.push(key);
    key = grouping === "day" ? addDays(key, 1) : grouping === "week" ? addDays(key, 7) : nextMonth(key);
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "8 Dec 2026", "Week of 7 Dec 2026", "Dec 2026". */
export function bucketLabel(key: string, grouping: Grouping): string {
  if (grouping === "month") return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  return grouping === "week" ? `Week of ${formatDateOnly(key)}` : formatDateOnly(key);
}

/** A short axis label: "8 Dec", "7 Dec", "Dec 26". */
export function bucketShortLabel(key: string, grouping: Grouping): string {
  const month = MONTHS[Number(key.slice(5, 7)) - 1];
  return grouping === "month" ? `${month} ${key.slice(2, 4)}` : `${Number(key.slice(8, 10))} ${month}`;
}

/** "1 – 9 Dec 2026", "28 Nov – 9 Dec 2026", "8 Dec 2026". */
export function periodLabel({ from, to }: Period): string {
  if (from === to) return formatDateOnly(from);
  return `${formatDateOnly(from)} – ${formatDateOnly(to)}`;
}

/** The UTC instants a period covers: [start of `from`, start of the day after `to`) in the shop's zone. */
export function periodBounds({ from, to }: Period, timeZone: string): { start: Date; end: Date } {
  const at = (date: string) => zonedMidnight(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)), timeZone);
  return { start: at(from), end: at(addDays(to, 1)) };
}
