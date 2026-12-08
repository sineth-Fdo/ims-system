"use client";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { SearchInput } from "@/components/data-table/toolbar";
import { useUrlParams } from "@/components/data-table/url-state";
import { GROUPING_LABELS, GROUPINGS, matchPreset, PERIOD_PRESETS, presetPeriod, type PeriodPreset } from "@/lib/reports/period";
import { SLOW_MOVING_DAYS, STOCK_LOCATION_FILTERS, type ReportFilter } from "@/lib/reports/catalog";

/**
 * One row of filters above everything they scope (the figures, chart and table all re-run on the
 * server for the same slice). The period is two shop-local days; presets are worked out from the
 * shop's `today` given by the server, never the browser's clock.
 */
export function ReportFilters({
  filters,
  today,
  from,
  to,
  grouping,
  searchPlaceholder = "Search…",
}: {
  filters: ReportFilter[];
  today: string;
  from: string;
  to: string;
  grouping: string;
  searchPlaceholder?: string;
}) {
  const { searchParams, setParams, isPending } = useUrlParams();
  const preset = matchPreset({ from, to }, today) ?? "custom";
  const clearSort = { sort: null, dir: null };

  return (
    <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center" aria-busy={isPending}>
      {filters.includes("period") && (
        <>
          <Select
            value={preset}
            onValueChange={(v) => {
              if (v === "custom") return;
              const p = presetPeriod(v as PeriodPreset, today);
              setParams({ from: p.from, to: p.to });
            }}
          >
            <SelectTrigger aria-label="Period" className="w-full sm:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIOD_PRESETS.map((p) => (
                <SelectItem key={p.key} value={p.key}>
                  {p.label}
                </SelectItem>
              ))}
              {preset === "custom" && <SelectItem value="custom">Custom dates</SelectItem>}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2">
            <Input type="date" aria-label="From" className="w-auto" value={from} max={to} onChange={(e) => e.target.value && setParams({ from: e.target.value })} />
            <span className="text-sm text-muted-foreground">to</span>
            <Input type="date" aria-label="To" className="w-auto" value={to} min={from} onChange={(e) => e.target.value && setParams({ to: e.target.value })} />
          </div>
        </>
      )}
      {filters.includes("grouping") && (
        <Select value={grouping} onValueChange={(v) => setParams({ group: v, ...clearSort })}>
          <SelectTrigger aria-label="Group by" className="w-full sm:w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {GROUPINGS.map((g) => (
              <SelectItem key={g} value={g}>
                {GROUPING_LABELS[g]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {filters.includes("asOf") && (
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">As of</span>
          <Input
            type="date"
            aria-label="As of"
            className="w-auto"
            value={searchParams.get("asOf") ?? today}
            max={today}
            onChange={(e) => setParams({ asOf: e.target.value && e.target.value < today ? e.target.value : null })}
          />
        </label>
      )}
      {filters.includes("location") && (
        <Select value={searchParams.get("location") ?? "main"} onValueChange={(v) => setParams({ location: v === "main" ? null : v })}>
          <SelectTrigger aria-label="Location" className="w-full sm:w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STOCK_LOCATION_FILTERS.map((l) => (
              <SelectItem key={l.value} value={l.value}>
                {l.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {filters.includes("days") && (
        <Select value={searchParams.get("days") ?? "90"} onValueChange={(v) => setParams({ days: v === "90" ? null : v })}>
          <SelectTrigger aria-label="Not sold for" className="w-full sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SLOW_MOVING_DAYS.map((d) => (
              <SelectItem key={d} value={String(d)}>
                Not sold for {d} days
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {filters.includes("search") && <SearchInput placeholder={searchPlaceholder} />}
      {isPending && <Spinner className="text-muted-foreground" aria-label="Updating the report" />}
    </div>
  );
}
