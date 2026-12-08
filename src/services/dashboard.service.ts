import "server-only";
import { prisma } from "@/lib/prisma";
import { can, type PermissionSubject } from "@/lib/permissions";
import { dec } from "@/lib/money";
import { addDays, localDateString } from "@/lib/dates";
import { bucketLabel, bucketShortLabel, periodBounds, periodBuckets, presetPeriod, type Period } from "@/lib/reports/period";
import { changePercent, percentOf } from "@/lib/reports/table";
import { getAllSettings } from "@/services/settings.service";
import { paymentTakings, salesBuckets, salesFigures, salesTotals } from "@/services/sales-report.service";

/**
 * Dashboard insights (RPT-06): every figure comes from the same queries as the reports, so the
 * dashboard and a report for the same days always agree. Needs reports.operational + sales.view;
 * profit figures need reports.financial (RPT-07).
 */
export async function getSalesInsights(user: PermissionSubject, now = new Date()) {
  if (!can(user, "reports.operational") || !can(user, "sales.view")) return null;
  const showCost = can(user, "reports.financial");
  const { localization } = await getAllSettings();
  const tz = localization.timezone;
  const today = localDateString(now, tz);

  const trend: Period = { from: addDays(today, -29), to: today };
  const month = presetPeriod("this_month", today);
  // The same days of last month (1st … today's day of the month, or its last day).
  const lastMonth = presetPeriod("last_month", today);
  const sameDay = `${lastMonth.from.slice(0, 8)}${today.slice(8, 10)}`;
  const lastMonthToDate: Period = { from: lastMonth.from, to: sameDay < lastMonth.to ? sameDay : lastMonth.to };

  const trendBounds = periodBounds(trend, tz);
  const monthBounds = periodBounds(month, tz);
  const beforeBounds = periodBounds(lastMonthToDate, tz);
  const todayBounds = periodBounds({ from: today, to: today }, tz);

  const [trendRows, thisMonth, before, top, takings] = await Promise.all([
    salesBuckets(trendBounds.start, trendBounds.end, "day", tz),
    salesTotals(monthBounds.start, monthBounds.end, tz),
    salesTotals(beforeBounds.start, beforeBounds.end, tz),
    prisma.$queryRaw<{ id: string; name: string; sku: string; net: string }[]>`
      WITH sold AS (
        SELECT si.product_id, sum(si.line_total) AS total FROM sale_item si JOIN sale s ON s.id = si.sale_id
         WHERE s.status = 'COMPLETED' AND s.sold_at >= ${monthBounds.start} AND s.sold_at < ${monthBounds.end} GROUP BY 1
      ), back AS (
        SELECT ri.product_id, sum(ri.line_total) AS total FROM sales_return_item ri JOIN sales_return r ON r.id = ri.return_id
         WHERE r.created_at >= ${monthBounds.start} AND r.created_at < ${monthBounds.end} GROUP BY 1
      )
      SELECT p.id::text, p.name, p.sku, (coalesce(sold.total, 0) - coalesce(back.total, 0))::text AS net
        FROM sold FULL JOIN back USING (product_id) JOIN product p ON p.id = product_id
       WHERE coalesce(sold.total, 0) - coalesce(back.total, 0) > 0
       ORDER BY coalesce(sold.total, 0) - coalesce(back.total, 0) DESC, p.name
       LIMIT 5`,
    paymentTakings(todayBounds.start, todayBounds.end, today, today),
  ]);

  const byDay = new Map(trendRows.map((r) => [r.bucket, r]));
  const points = periodBuckets(trend, "day").map((key) => ({
    key,
    label: bucketLabel(key, "day"),
    shortLabel: bucketShortLabel(key, "day"),
    value: salesFigures(byDay.get(key)).netSales.toFixed(2),
  }));
  const trendTotal = points.reduce((s, p) => s.plus(dec(p.value)), dec(0));

  return {
    today,
    currency: localization.currency,
    trend: { from: trend.from, to: trend.to, points, total: trendTotal.toFixed(2) },
    month: {
      from: month.from,
      netSales: thisMonth.netSales.toFixed(2),
      sales: thisMonth.sales,
      /** vs the same days of last month. */
      change: changePercent(thisMonth.netSales, before.netSales),
      grossProfit: showCost ? thisMonth.profit.toFixed(2) : null,
      margin: showCost ? percentOf(thisMonth.profit, thisMonth.revenue) : null,
    },
    topProducts: top.map((t) => ({ ...t, net: dec(t.net).toFixed(2) })),
    takingsToday: takings
      .map((t) => ({ name: t.name, net: dec(t.till).plus(dec(t.account)).minus(dec(t.refunds)).toFixed(2) }))
      .filter((t) => !dec(t.net).isZero()),
  };
}
export type SalesInsights = NonNullable<Awaited<ReturnType<typeof getSalesInsights>>>;
