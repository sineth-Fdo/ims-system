"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatAmount } from "@/lib/money";
import { formatQuantity } from "@/lib/reports/table";

export type ColumnPoint = { key: string; label: string; shortLabel: string; value: string };

const HEIGHT = 240;
const TOP = 22; // room for the direct label on the tallest column
const BOTTOM = 26; // x-axis labels (inside the box, so the card never scrolls)
const MAX_BAR = 24;

/** Clean tick step (1, 2 or 5 × 10ⁿ) for about `count` intervals. */
function niceStep(span: number, count = 4) {
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}

/** Axis labels: in full under 10,000 (2,500), compact above (12K, 1.5M), one style per axis. */
function tickFormatter(maxAbs: number) {
  if (maxAbs < 10_000) return (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return (v: number) => {
    const abs = Math.abs(v);
    const [div, suffix] = abs >= 1e9 ? [1e9, "B"] : abs >= 1e6 ? [1e6, "M"] : abs >= 1e3 ? [1e3, "K"] : [1, ""];
    return `${Number((v / div).toFixed(1)).toLocaleString("en-US")}${suffix}`;
  };
}

/** A column with a 4px rounded data end and a square end on the baseline (up or down). */
function columnPath(x: number, w: number, y0: number, y1: number) {
  const r = Math.min(4, w / 2, Math.abs(y1 - y0));
  if (y1 <= y0) {
    // grows up from the baseline y0 to y1
    return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  }
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}

/**
 * One series of columns over time (net sales per day, gross profit per month…). Interactive by
 * default: hover or arrow keys show each column's value; the report table below is the table view
 * with every value, so the tooltip never gates a number.
 */
export function ColumnChart({ title, measure, type, points, currency }: { title: string; measure: string; type: "money" | "qty" | "int"; points: ColumnPoint[]; currency: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const format = (v: string) => (type === "money" ? `${currency} ${formatAmount(v)}` : type === "qty" ? formatQuantity(v) : Number(v).toLocaleString("en-US"));
  const values = useMemo(() => points.map((p) => Number(p.value)), [points]);

  const layout = useMemo(() => {
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const span = max - min || 1;
    const step = niceStep(span);
    const lo = Math.floor(min / step) * step;
    const hi = Math.max(Math.ceil(max / step) * step, lo + step);
    const ticks: number[] = [];
    for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Number(t.toPrecision(12)));
    const fmt = tickFormatter(Math.max(Math.abs(lo), Math.abs(hi)));
    const left = Math.max(...ticks.map((t) => fmt(t).length)) * 7 + 10;
    const plotW = Math.max(0, width - left - 4);
    const plotH = HEIGHT - TOP - BOTTOM;
    const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * plotH;
    const band = points.length ? plotW / points.length : plotW;
    const barW = Math.max(1, Math.min(MAX_BAR, band - Math.max(2, band * 0.3)));
    const labelEvery = Math.max(1, Math.ceil(56 / Math.max(band, 1)));
    return { ticks, fmt, left, plotW, plotH, y, band, barW, labelEvery, zero: y(0) };
  }, [values, width, points.length]);

  const maxIndex = values.length ? values.indexOf(Math.max(...values)) : -1;
  const minIndex = values.length ? values.indexOf(Math.min(...values)) : -1;
  const allZero = values.every((v) => v === 0);
  const activePoint = active === null ? null : points[active];
  const summary = points.length
    ? `${title}. ${points.length} ${points.length === 1 ? "column" : "columns"} from ${points[0].label} to ${points[points.length - 1].label}. Highest: ${format(points[maxIndex].value)} on ${points[maxIndex].label}. Use the arrow keys to read each value; the table below lists them all.`
    : `${title}: no data.`;

  function pick(clientX: number) {
    const el = boxRef.current;
    if (!el || !points.length) return;
    const x = clientX - el.getBoundingClientRect().left - layout.left;
    setActive(Math.max(0, Math.min(points.length - 1, Math.floor(x / layout.band))));
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!points.length) return;
    const last = points.length - 1;
    const next =
      e.key === "ArrowRight" ? Math.min(last, (active ?? -1) + 1) : e.key === "ArrowLeft" ? Math.max(0, (active ?? last + 1) - 1) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  }

  const tooltipLeft = active === null ? 0 : Math.min(Math.max(layout.left + active * layout.band + layout.band / 2, 70), Math.max(width - 70, 70));

  return (
    <figure className="space-y-2">
      <figcaption className="text-sm font-medium">{title}</figcaption>
      <div
        ref={boxRef}
        className="relative rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        style={{ height: HEIGHT }}
        tabIndex={0}
        role="group"
        aria-roledescription="chart"
        aria-label={summary}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
      >
        {width > 0 && (
          <svg width={width} height={HEIGHT} aria-hidden className="block overflow-visible">
            {layout.ticks.map((t) => (
              <g key={t}>
                <line x1={layout.left} x2={layout.left + layout.plotW} y1={layout.y(t)} y2={layout.y(t)} stroke="var(--border)" strokeWidth={1} shapeRendering="crispEdges" />
                <text x={layout.left - 8} y={layout.y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                  {layout.fmt(t)}
                </text>
              </g>
            ))}
            {active !== null && <rect x={layout.left + active * layout.band} y={TOP} width={layout.band} height={layout.plotH} className="fill-muted" opacity={0.7} />}
            {points.map((p, i) => {
              const v = values[i];
              if (v === 0) return null;
              const x = layout.left + i * layout.band + (layout.band - layout.barW) / 2;
              return (
                <path key={p.key} d={columnPath(x, layout.barW, layout.zero, layout.y(v))} fill="var(--viz-series-1)" opacity={active === null || active === i ? 1 : 0.75} />
              );
            })}
            <line x1={layout.left} x2={layout.left + layout.plotW} y1={layout.zero} y2={layout.zero} stroke="var(--muted-foreground)" strokeOpacity={0.5} strokeWidth={1} shapeRendering="crispEdges" />
            {/* Direct labels: only the extremes (the highest column, and the lowest when it is below zero). */}
            {!allZero &&
              [maxIndex, ...(values[minIndex] < 0 && minIndex !== maxIndex ? [minIndex] : [])].map((i) => (
                <text
                  key={`label-${i}`}
                  x={Math.min(Math.max(layout.left + i * layout.band + layout.band / 2, layout.left + 30), layout.left + layout.plotW - 30)}
                  y={values[i] >= 0 ? layout.y(values[i]) - 6 : layout.y(values[i]) + 14}
                  textAnchor="middle"
                  className="fill-foreground text-[11px] font-medium tabular-nums"
                >
                  {layout.fmt(values[i])}
                </text>
              ))}
            {points.map((p, i) =>
              i % layout.labelEvery === 0 ? (
                <text key={`x-${p.key}`} x={layout.left + i * layout.band + layout.band / 2} y={HEIGHT - 8} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                  {p.shortLabel}
                </text>
              ) : null,
            )}
            {allZero && (
              <text x={layout.left + layout.plotW / 2} y={TOP + layout.plotH / 2} textAnchor="middle" className="fill-muted-foreground text-xs">
                Nothing in this period
              </text>
            )}
          </svg>
        )}
        {activePoint && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border bg-popover px-2.5 py-1.5 text-popover-foreground shadow-sm"
            style={{ left: tooltipLeft }}
          >
            <p className="text-sm font-semibold tabular-nums">{format(activePoint.value)}</p>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: "var(--viz-series-1)" }} aria-hidden />
              {activePoint.label}
            </p>
          </div>
        )}
        <p className="sr-only" aria-live="polite">
          {activePoint ? `${activePoint.label}: ${format(activePoint.value)}` : ""}
        </p>
      </div>
      <p className="sr-only">{measure}</p>
    </figure>
  );
}
