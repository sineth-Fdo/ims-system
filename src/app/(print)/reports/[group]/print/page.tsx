import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shared/states";
import { PrintButton } from "@/components/shared/print-button";
import { requirePageUser } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { REPORT_GROUPS, visibleViews } from "@/lib/reports/catalog";
import { formatCell, isNumeric, sortRows } from "@/lib/reports/table";
import { reportQuery } from "@/lib/validations/reports";
import { buildReport } from "@/services/report.service";
import { getAllSettings } from "@/services/settings.service";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Report" };

/** Rows on a printed report at most; the Excel export has them all. */
const PRINT_ROW_LIMIT = 2000;

/** A report on A4 landscape paper: the same figures as the screen, every row, no controls. */
export default async function ReportPrintPage({ params, searchParams }: PageProps<"/reports/[group]/print">) {
  const user = await requirePageUser();
  const { group: groupKey } = await params;
  const group = REPORT_GROUPS.find((g) => g.key === groupKey);
  if (!group) notFound();
  const views = visibleViews(user, group);
  const parsed = reportQuery.safeParse(await searchParams);
  const query = parsed.success ? parsed.data : reportQuery.parse({});
  const requested = group.views.find((v) => v.key === query.view);
  if (!views.length || (requested && !views.includes(requested))) return <AccessDenied />;
  const view = requested ?? views[0];
  const [doc, settings] = await Promise.all([buildReport(user, group.key, { ...query, view: view.key }), getAllSettings()]);
  const { rows } = sortRows(doc.table, { key: query.sort, dir: query.dir });
  const printed = rows.slice(0, PRINT_ROW_LIMIT);
  const shop = settings["shop.profile"];
  const columns = doc.table.columns;

  return (
    <article className="space-y-4 text-[11px] leading-snug print:text-[10px]">
      <style>{"@page { size: A4 landscape; margin: 10mm; }"}</style>
      <div className="flex justify-end print:hidden">
        <PrintButton />
      </div>
      <header className="flex items-start justify-between gap-6 border-b pb-3">
        <div>
          <p className="text-base font-semibold">{shop.name}</p>
          <h1 className="text-lg font-semibold">{doc.title}</h1>
          <p>
            {doc.periodLabel}
            {doc.filters.length > 0 && ` · ${doc.filters.join(" · ")}`} · amounts in {doc.currency}
          </p>
        </div>
        <p className="text-right text-neutral-500">
          Printed {formatDateTime(new Date(), settings.localization.timezone)}
          <br />
          by {user.fullName}
        </p>
      </header>
      {doc.stats.length > 0 && (
        <dl className="grid grid-cols-4 gap-x-6 gap-y-2 break-inside-avoid">
          {doc.stats.map((s) => (
            <div key={s.label}>
              <dt className="text-neutral-500">{s.label}</dt>
              <dd className="text-sm font-semibold">{s.value === null ? "—" : s.type === "money" ? formatAmount(s.value) : formatCell(s.type, s.value)}</dd>
            </div>
          ))}
        </dl>
      )}
      <table className="w-full border-collapse">
        <thead className="table-header-group">
          <tr className="border-b border-black">
            {columns.map((c) => (
              <th key={c.key} className={cn("px-1 py-1 text-left font-semibold", isNumeric(c.type) && "text-right")}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {printed.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="py-4 text-center text-neutral-500">
                {doc.table.emptyMessage}
              </td>
            </tr>
          )}
          {printed.map((r) => (
            <tr key={r.id} className="break-inside-avoid border-b border-neutral-200">
              {columns.map((c, i) => (
                <td key={c.key} className={cn("px-1 py-0.5 align-top", isNumeric(c.type) && "text-right tabular-nums")}>
                  {r.display?.[c.key] ?? formatCell(c.type, r.cells[c.key] ?? null)}
                  {i === 0 && r.detail && <span className="block font-mono text-neutral-500">{r.detail}</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {doc.table.totals && printed.length > 0 && (
          <tfoot className="table-row-group">
            <tr className="border-t-2 border-black font-semibold">
              {columns.map((c, i) => {
                const v = doc.table.totals![c.key];
                return (
                  <td key={c.key} className={cn("px-1 py-1", isNumeric(c.type) && "text-right tabular-nums")}>
                    {i === 0 ? String(v ?? "Total") : v === null || v === undefined ? "" : formatCell(c.type, v)}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        )}
      </table>
      {rows.length > PRINT_ROW_LIMIT && (
        <p>
          The first {PRINT_ROW_LIMIT.toLocaleString("en-US")} of {rows.length.toLocaleString("en-US")} rows are printed; the totals cover all of them. Export to Excel for every row.
        </p>
      )}
      {doc.notes.length > 0 && (
        <footer className="space-y-0.5 border-t pt-2 text-neutral-600 break-inside-avoid">
          {doc.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </footer>
      )}
    </article>
  );
}
