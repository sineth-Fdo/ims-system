import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Loading placeholders shaped like the real content (page header, filter bar, summary cards,
 * charts, tables, forms), so a page keeps its layout while it loads and nothing jumps when the
 * data arrives. Each wrapper is marked aria-busy with a label for screen readers.
 */

/** Varying widths so placeholder text looks like text, not a grid of identical bars. */
const TEXT_WIDTHS = ["w-3/4", "w-1/2", "w-2/3", "w-5/6", "w-2/5", "w-3/5"];
const width = (i: number) => TEXT_WIDTHS[i % TEXT_WIDTHS.length];

export function LoadingRegion({ label = "Loading", className, children }: { label?: string; className?: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className={className}>
      <span className="sr-only">{label}…</span>
      <div aria-hidden>{children}</div>
    </div>
  );
}

export function PageHeaderSkeleton({ actions = 1, description = true }: { actions?: number; description?: boolean }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        {description && <Skeleton className="h-4 w-80 max-w-full" />}
      </div>
      {actions > 0 && (
        <div className="flex gap-2">
          {Array.from({ length: actions }, (_, i) => (
            <Skeleton key={i} className="h-8 w-28" />
          ))}
        </div>
      )}
    </div>
  );
}

export function ToolbarSkeleton({ filters = 2 }: { filters?: number }) {
  return (
    <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
      <Skeleton className="h-8 w-full sm:w-72" />
      {Array.from({ length: filters }, (_, i) => (
        <Skeleton key={i} className="h-8 w-full sm:w-36" />
      ))}
    </div>
  );
}

export function StatCardsSkeleton({ count = 3, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {Array.from({ length: count }, (_, i) => (
        <Card key={i}>
          <CardHeader className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-7 w-36" />
            <Skeleton className={cn("h-3", width(i))} />
          </CardHeader>
        </Card>
      ))}
    </div>
  );
}

/** Column heights for the chart placeholder: a gentle, fixed wave (no randomness, so server and client agree). */
const BAR_HEIGHTS = [45, 60, 38, 72, 55, 80, 64, 50, 70, 42, 66, 58, 76, 48, 62, 54, 68, 40];

export function ChartSkeleton({ bars = 18, className }: { bars?: number; className?: string }) {
  return (
    <div className={cn("space-y-3", className)}>
      <Skeleton className="h-4 w-48" />
      <div className="flex h-60 items-end gap-1.5 border-b pb-px pl-10">
        {Array.from({ length: bars }, (_, i) => (
          <Skeleton key={i} className="max-w-6 flex-1 rounded-b-none" style={{ height: `${BAR_HEIGHTS[i % BAR_HEIGHTS.length]}%` }} />
        ))}
      </div>
    </div>
  );
}

export function TableSkeleton({ rows = 8, columns = 5, className }: { rows?: number; columns?: number; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-lg border", className)}>
      <div className="flex gap-4 border-b bg-muted/40 px-4 py-3">
        {Array.from({ length: columns }, (_, c) => (
          <Skeleton key={c} className={cn("h-4", c === 0 ? "flex-[2]" : "flex-1")} />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-4 border-b px-4 py-3 last:border-b-0">
          {Array.from({ length: columns }, (_, c) => (
            <div key={c} className={cn("flex", c === 0 ? "flex-[2] flex-col gap-1.5" : "flex-1 justify-end")}>
              <Skeleton className={cn("h-4", c === 0 ? width(r) : "w-2/3")} />
              {c === 0 && <Skeleton className="h-3 w-20" />}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function FormSkeleton({ fields = 6 }: { fields?: number }) {
  return (
    <Card>
      <CardContent className="grid gap-5 sm:grid-cols-2">
        {Array.from({ length: fields }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-8 w-full" />
          </div>
        ))}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-28" />
        </div>
      </CardContent>
    </Card>
  );
}

// ── Whole pages ─────────────────────────────────────────────────────────────

/** A list page: header, search and filters, table, pagination. */
export function ListPageSkeleton() {
  return (
    <LoadingRegion label="Loading the page">
      <PageHeaderSkeleton />
      <ToolbarSkeleton />
      <TableSkeleton />
      <div className="mt-4 flex justify-between">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-7 w-48" />
      </div>
    </LoadingRegion>
  );
}

/** A record's page (a sale, a purchase, a customer…): header, summary cards, lines. */
export function DetailPageSkeleton() {
  return (
    <LoadingRegion label="Loading the details">
      <PageHeaderSkeleton actions={2} />
      <StatCardsSkeleton count={3} />
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <CardContent>
          <TableSkeleton rows={5} columns={5} />
        </CardContent>
      </Card>
    </LoadingRegion>
  );
}

/** A create / edit page. */
export function FormPageSkeleton() {
  return (
    <LoadingRegion label="Loading the form">
      <PageHeaderSkeleton actions={0} />
      <FormSkeleton />
    </LoadingRegion>
  );
}

/** The figures of a report: summary cards, chart, table. */
export function ReportBodySkeleton({ chart = true }: { chart?: boolean }) {
  return (
    <LoadingRegion label="Loading the report">
      <Skeleton className="mb-3 h-4 w-96 max-w-full" />
      <StatCardsSkeleton count={4} className="lg:grid-cols-4" />
      {chart && (
        <Card className="mb-6">
          <CardContent>
            <ChartSkeleton />
          </CardContent>
        </Card>
      )}
      <TableSkeleton rows={10} columns={6} />
    </LoadingRegion>
  );
}

/** The sales insights on the dashboard: trend chart, month figures, top products, takings. */
export function SalesInsightsSkeleton() {
  return (
    <LoadingRegion label="Loading the sales figures" className="mb-6 space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-7 w-36" />
          </CardHeader>
          <CardContent>
            <ChartSkeleton bars={30} />
          </CardContent>
        </Card>
        <StatCardsSkeleton count={2} className="mb-0 sm:grid-cols-1 lg:grid-cols-1" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1].map((k) => (
          <Card key={k}>
            <CardHeader className="space-y-2">
              <Skeleton className="h-5 w-44" />
              <Skeleton className="h-4 w-60" />
            </CardHeader>
            <CardContent className="space-y-4">
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="space-y-1.5">
                  <div className="flex justify-between gap-3">
                    <Skeleton className={cn("h-4", width(i))} />
                    <Skeleton className="h-4 w-20" />
                  </div>
                  {k === 0 && <Skeleton className="h-2 w-full rounded-full" />}
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </LoadingRegion>
  );
}
