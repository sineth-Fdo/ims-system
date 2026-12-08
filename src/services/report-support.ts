import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { can, type PermissionSubject } from "@/lib/permissions";
import { dec, type DecimalInput } from "@/lib/money";
import { localDateString } from "@/lib/dates";
import { effectiveGrouping, periodBounds, resolvePeriod, type Grouping, type Period } from "@/lib/reports/period";
import type { ReportQuery } from "@/lib/validations/reports";
import type { ReportDocument } from "@/lib/reports/table";
import type { AllSettings } from "@/lib/settings/definitions";

/**
 * What every report builder needs: who is asking, the shop's clock and currency, and the period
 * turned into UTC instants. Built once per request by report.service.ts.
 */
export type ReportScope = {
  user: PermissionSubject;
  query: ReportQuery;
  timeZone: string;
  currency: string;
  /** The shop's today, YYYY-MM-DD. */
  today: string;
  period: Period & { shortened: boolean };
  grouping: Grouping;
  /** [start, end) of the period in UTC, from the shop's local midnights (RPT-05). */
  start: Date;
  end: Date;
  /** Cost, profit and valuation figures (RPT-07). */
  showCost: boolean;
};

export function reportScope(user: PermissionSubject, query: ReportQuery, settings: Pick<AllSettings, "localization">, now = new Date()): ReportScope {
  const { timezone: timeZone, currency } = settings.localization;
  const today = localDateString(now, timeZone);
  const period = resolvePeriod({ from: query.from, to: query.to }, today);
  const { start, end } = periodBounds(period, timeZone);
  return {
    user,
    query,
    timeZone,
    currency,
    today,
    period,
    grouping: effectiveGrouping(period, query.group),
    start,
    end,
    showCost: can(user, "reports.financial"),
  };
}

/**
 * The shop-local bucket (day, ISO week starting Monday, or month) of a timestamp column, as
 * 'YYYY-MM-DD'. `AT TIME ZONE` turns the UTC instant into shop wall-clock time first, so a sale at
 * 00:30 local time lands on its local day, never the previous UTC day.
 */
export function localBucketSql(column: Prisma.Sql, grouping: Grouping, timeZone: string): Prisma.Sql {
  return Prisma.sql`to_char(date_trunc(${grouping}, ${column} AT TIME ZONE ${timeZone}), 'YYYY-MM-DD')`;
}

/** The same for a `date` column (payment dates), which has no time of day to convert. */
export function dateBucketSql(column: Prisma.Sql, grouping: Grouping): Prisma.Sql {
  return Prisma.sql`to_char(date_trunc(${grouping}, ${column}::timestamp), 'YYYY-MM-DD')`;
}

/** Money from SQL text ("1234.5" or null) as a fixed 2-decimal string. */
export const money = (v: DecimalInput | null | undefined) => dec(v ?? 0).toFixed(2);
/** A quantity from SQL text, without trailing zeros. */
export const qty = (v: DecimalInput | null | undefined) => dec(v ?? 0).toDecimalPlaces(3).toFixed();

/** Searching names: "%word%" with LIKE wildcards in the word escaped. */
export function likeAny(word: string) {
  return `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Rows a report reads at most; more is reported as truncated (exports and print say so). */
export const REPORT_ROW_LIMIT = 20_000;

/** What a report builder returns; report.service.ts adds the title, period and currency. */
export type ReportBody = Pick<ReportDocument, "stats" | "chart" | "table" | "notes"> & {
  /** Filters in words, beyond the period ("Search: brake"). */
  filters?: string[];
  /** Overrides the period line, e.g. "As of 9 Dec 2026" for snapshots. */
  periodLabel?: string;
};
