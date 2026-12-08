import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PrinterIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { TablePagination } from "@/components/data-table/table-pagination";
import { ColumnChart } from "@/components/reports/column-chart";
import { ExportButton } from "@/components/reports/export-button";
import { ReportFilters } from "@/components/reports/report-filters";
import { LinkPending } from "@/components/shared/link-pending";
import { ReportBodySkeleton } from "@/components/shared/skeletons";
import { ReportNotes, ReportStats, ReportTable } from "@/components/reports/report-view";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { REPORT_GROUPS, visibleViews } from "@/lib/reports/catalog";
import { sortRows } from "@/lib/reports/table";
import { viewHref, withParams, type SearchParams } from "@/lib/reports/url";
import { reportQuery, type ReportQuery } from "@/lib/validations/reports";
import { buildReport, reportPeriod } from "@/services/report.service";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Reports" };

/** Rows per page on screen (the report schema allows 10–200; print and Excel always have every row). */
const REPORT_PAGE_SIZES = [10, 25, 50, 100, 200];

const SEARCH_PLACEHOLDERS: Record<string, string> = {
  customers: "Customer name, code or phone…",
  suppliers: "Supplier name or code…",
};

/** One report group (sales, purchases, stock, financial): view tabs, filters, figures, chart and table. */
export default async function ReportGroupPage({ params, searchParams }: PageProps<"/reports/[group]">) {
  const user = await requirePageUser();
  const { group: groupKey } = await params;
  const group = REPORT_GROUPS.find((g) => g.key === groupKey);
  if (!group) notFound();
  const views = visibleViews(user, group);
  if (!views.length) return <AccessDenied />;
  const raw = await searchParams;
  const parsed = reportQuery.safeParse(raw);
  const query = parsed.success ? parsed.data : reportQuery.parse({});
  // A view the user may not open (e.g. valuation without reports.financial) is refused, not swapped.
  const requested = group.views.find((v) => v.key === query.view);
  if (requested && !views.includes(requested)) return <AccessDenied />;
  const view = requested ?? views[0];

  const base = `/reports/${group.key}`;
  const period = await reportPeriod(user, query);
  const exportParams = { ...raw, view: view.key, page: undefined, pageSize: undefined };
  // A new key for every change of filters, sort or page: the figures below show their skeleton
  // again while the server builds the new report, instead of the old figures under new filters.
  const bodyKey = withParams("", { ...raw, view: view.key });

  return (
    <>
      <PageHeader
        title={group.title}
        description={view.description}
        actions={
          <>
            <Button variant="outline" asChild>
              <a href={withParams(`/reports/${group.key}/print`, exportParams)} target="_blank" rel="noopener">
                <PrinterIcon /> Print
              </a>
            </Button>
            <ExportButton href={withParams(`/api/reports/${group.key}/export`, exportParams)} />
          </>
        }
      />
      {views.length > 1 && (
        <nav aria-label={`${group.title} views`} className="mb-4 -mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {views.map((v) => (
            <Link
              key={v.key}
              href={viewHref(base, raw, v.key)}
              aria-current={v.key === view.key ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm whitespace-nowrap transition-colors",
                v.key === view.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {v.title}
              {v.key !== view.key && <LinkPending className="-mr-1" />}
            </Link>
          ))}
        </nav>
      )}
      <ReportFilters
        filters={view.filters}
        today={period.today}
        from={period.from}
        to={period.to}
        grouping={period.grouping}
        searchPlaceholder={SEARCH_PLACEHOLDERS[view.key] ?? "Product name, SKU, brand or part number…"}
      />
      <Suspense key={bodyKey} fallback={<ReportBodySkeleton chart={view.filters.includes("grouping")} />}>
        <ReportBody user={user} groupKey={group.key} base={base} raw={raw} query={{ ...query, view: view.key }} />
      </Suspense>
      {!can(user, "reports.financial") && group.key !== "financial" && (
        <p className="mt-3 text-xs text-muted-foreground">Cost, profit and stock value figures are only shown to users with the financial reports permission.</p>
      )}
    </>
  );
}

/** The figures: built on the server for the current filters, streamed in behind a skeleton. */
async function ReportBody({
  user,
  groupKey,
  base,
  raw,
  query,
}: {
  user: Awaited<ReturnType<typeof requirePageUser>>;
  groupKey: string;
  base: string;
  raw: SearchParams;
  query: ReportQuery;
}) {
  const doc = await buildReport(user, groupKey, query);
  const sorted = sortRows(doc.table, { key: query.sort, dir: query.dir });
  const pageCount = Math.max(1, Math.ceil(sorted.rows.length / query.pageSize));
  const page = Math.min(query.page, pageCount);
  const pageRows = sorted.rows.slice((page - 1) * query.pageSize, page * query.pageSize);

  return (
    <>
      <p className="mb-3 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{doc.title}</span> · {doc.periodLabel}
        {doc.filters.length > 0 && ` · ${doc.filters.join(" · ")}`} · amounts in {doc.currency}
      </p>
      <ReportStats stats={doc.stats} currency={doc.currency} />
      {doc.chart && doc.chart.points.length > 1 && (
        <Card className="mb-6">
          <CardContent>
            <ColumnChart title={doc.chart.title} measure={doc.chart.measure} type={doc.chart.type} points={doc.chart.points} currency={doc.currency} />
          </CardContent>
        </Card>
      )}
      <ReportTable
        columns={doc.table.columns}
        rows={pageRows}
        totals={doc.table.totals}
        detailLabel={doc.table.detailLabel}
        sort={{ key: sorted.key, dir: sorted.dir }}
        sortHref={(key, dir) => withParams(base, raw, { view: query.view, sort: key, dir, page: null })}
        emptyMessage={doc.table.emptyMessage}
      />
      {sorted.rows.length > 0 && (
        <TablePagination basePath={base} params={{ ...raw, view: query.view }} page={page} pageSize={query.pageSize} total={sorted.rows.length} pageSizes={REPORT_PAGE_SIZES} />
      )}
      <ReportNotes notes={doc.notes} />
    </>
  );
}
