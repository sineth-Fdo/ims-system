import Link from "next/link";
import { LinkPending } from "@/components/shared/link-pending";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, InfoIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount } from "@/lib/money";
import { formatCell, isNumeric, type ReportCell, type ReportColumn, type ReportRow, type ReportStat } from "@/lib/reports/table";
import { cn } from "@/lib/utils";

/** The headline figures of a report. Values use proportional figures (they stand alone). */
export function ReportStats({ stats, currency }: { stats: ReportStat[]; currency: string }) {
  if (!stats.length) return null;
  return (
    <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {stats.map((s) => {
        const value = s.value === null ? "—" : s.type === "money" ? `${currency} ${formatAmount(s.value)}` : formatCell(s.type, s.value);
        const change = s.change ? Number(s.change) : null;
        const good = change === null || change === 0 ? null : s.upIsGood === false ? change < 0 : change > 0;
        return (
          <Card key={s.label} className="gap-1 py-4">
            <CardHeader className="gap-1 px-4">
              <CardDescription>{s.label}</CardDescription>
              <CardTitle className={cn("text-xl break-words", s.type === "text" && "text-base", s.alert && "text-destructive")}>{value}</CardTitle>
              {change !== null && (
                <p className={cn("flex items-center gap-1 text-xs font-medium", good === null ? "text-muted-foreground" : good ? "text-emerald-700 dark:text-emerald-400" : "text-destructive")}>
                  {change > 0 ? <TrendingUpIcon className="size-3.5" aria-hidden /> : change < 0 ? <TrendingDownIcon className="size-3.5" aria-hidden /> : null}
                  <span>
                    {change > 0 ? "Up" : change < 0 ? "Down" : "No change"} {change !== 0 && `${Math.abs(change).toFixed(1)}%`}
                  </span>
                </p>
              )}
              {s.hint && <p className="text-xs text-muted-foreground">{s.hint}</p>}
            </CardHeader>
          </Card>
        );
      })}
    </div>
  );
}

const cellText = (column: ReportColumn, row: ReportRow | null, value: ReportCell) => row?.display?.[column.key] ?? formatCell(column.type, value);
const isNegative = (column: ReportColumn, value: ReportCell) => isNumeric(column.type) && value !== null && String(value).startsWith("-");

/**
 * The report table. Column headers sort the whole report (not just this page) through the URL;
 * the totals row covers every row. Secondary columns are hidden on narrow screens only.
 */
export function ReportTable({
  columns,
  rows,
  totals,
  detailLabel,
  sort,
  sortHref,
  emptyMessage,
}: {
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, ReportCell> | null;
  detailLabel?: string;
  sort: { key: string; dir: "asc" | "desc" };
  /** Link that sorts by a column in a direction. */
  sortHref: (key: string, dir: "asc" | "desc") => string;
  emptyMessage: string;
}) {
  const hidden = (c: ReportColumn) => (c.secondary ? "hidden lg:table-cell" : "");
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((c) => {
              const active = sort.key === c.key;
              const nextDir = active ? (sort.dir === "asc" ? "desc" : "asc") : isNumeric(c.type) ? "desc" : "asc";
              const Icon = active ? (sort.dir === "asc" ? ArrowUpIcon : ArrowDownIcon) : ArrowUpDownIcon;
              return (
                <TableHead
                  key={c.key}
                  className={cn(hidden(c), isNumeric(c.type) && "text-right", "whitespace-nowrap")}
                  aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                >
                  <Link
                    href={sortHref(c.key, nextDir)}
                    scroll={false}
                    className={cn("inline-flex items-center gap-1 hover:text-foreground", active ? "text-foreground" : "text-muted-foreground")}
                    title={c.hint ? `${c.hint}. Sort by ${c.label.toLowerCase()}.` : `Sort by ${c.label.toLowerCase()}`}
                  >
                    {c.label}
                    {c.hint && <InfoIcon className="size-3 opacity-60" aria-hidden />}
                    <Icon className={cn("size-3", !active && "opacity-40")} aria-hidden />
                    <LinkPending className="size-3" />
                  </Link>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns.length} className="py-10 text-center text-muted-foreground">
                {emptyMessage}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((r) => (
              <TableRow key={r.id}>
                {columns.map((c, i) => {
                  const value = r.cells[c.key] ?? null;
                  const text = cellText(c, r, value);
                  const link = r.links?.[c.key];
                  return (
                    <TableCell
                      key={c.key}
                      className={cn(hidden(c), isNumeric(c.type) && "text-right tabular-nums", i === 0 && "max-w-80 whitespace-normal", isNegative(c, value) && "text-destructive")}
                    >
                      {link ? (
                        <Link href={link} className={cn(i === 0 && "font-medium", "hover:underline")}>
                          {text}
                        </Link>
                      ) : (
                        <span className={cn(i === 0 && "font-medium", text === "—" && "text-muted-foreground")}>{text}</span>
                      )}
                      {i === 0 && r.detail && (
                        <span className="block font-mono text-xs font-normal text-muted-foreground">
                          {detailLabel ? <span className="sr-only">{detailLabel} </span> : null}
                          {r.detail}
                        </span>
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          )}
          {totals && rows.length > 0 && (
            <TableRow className="border-t-2 bg-muted/40 font-medium hover:bg-muted/40">
              {columns.map((c, i) => {
                const value = totals[c.key] ?? null;
                return (
                  <TableCell key={c.key} className={cn(hidden(c), isNumeric(c.type) && "text-right tabular-nums", isNegative(c, value) && "text-destructive")}>
                    {i === 0 ? String(value ?? "Total") : value === null || value === undefined ? "" : cellText(c, null, value)}
                  </TableCell>
                );
              })}
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

export function ReportNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="mt-6 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
      <p className="mb-1 font-medium text-foreground">How these figures are worked out</p>
      <ul className="list-disc space-y-1 pl-5">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}
