import { withApi, parseQuery } from "@/lib/api/handler";
import { prisma } from "@/lib/prisma";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { formatDateTime } from "@/lib/dates";
import { buildXlsx } from "@/lib/xlsx";
import { reportFileName, reportToXlsx } from "@/lib/reports/export";
import { sortRows } from "@/lib/reports/table";
import { reportQuery } from "@/lib/validations/reports";
import { recordAudit } from "@/services/audit.service";
import { buildReport, reportPeriod } from "@/services/report.service";
import { getAllSettings } from "@/services/settings.service";

/**
 * GET /api/reports/{group}/export?view=…&from=…&to=… → the report as an Excel file, with the same
 * figures, sort order and permission checks as the report page (buildReport). Exports are
 * rate-limited and recorded in the audit log (they take business data out of the system).
 */
export const GET = withApi<{ group: string }>({}, async ({ req, ctx, params }) => {
  const query = parseQuery(req, reportQuery);
  await consumeRateLimit(`report-export:${ctx.user.id}`, RATE_LIMITS.reportExport);
  const [doc, period, settings] = await Promise.all([buildReport(ctx.user, params.group, query), reportPeriod(ctx.user, query), getAllSettings()]);
  const { rows } = sortRows(doc.table, { key: query.sort, dir: query.dir });
  const file = await buildXlsx(
    reportToXlsx(doc, rows, {
      shopName: settings["shop.profile"].name,
      generatedAt: formatDateTime(new Date(), settings.localization.timezone),
      generatedBy: ctx.user.fullName,
    }),
  );
  await recordAudit(prisma, ctx, {
    action: "report.exported",
    entityType: "Report",
    changes: { report: `${doc.group}/${doc.view}`, period: doc.periodLabel, filters: doc.filters, rows: rows.length },
  });
  const name = reportFileName(doc, period.from, period.to);
  return new Response(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "content-length": String(file.length),
      "cache-control": "no-store",
    },
  });
});
