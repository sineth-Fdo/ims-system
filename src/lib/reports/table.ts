import { dec, formatAmount, type DecimalInput } from "@/lib/money";
import { formatDateOnly } from "@/lib/dates";

/**
 * One shape for every report, so the screen, the printed page and the Excel file show exactly
 * the same figures (they are built once, on the server, from database queries: RPT-06).
 *
 * Values travel as strings so money never becomes a float: money "1234.50", quantities "2.5",
 * percentages "12.5" (meaning 12.5 %), dates "2026-12-08". Counts are numbers.
 * Columns a user may not see (cost, profit) are left out on the server, never just hidden.
 */
export type ColumnType = "text" | "money" | "qty" | "int" | "percent" | "date";
export type ReportCell = string | number | null;

export type ReportColumn = {
  key: string;
  label: string;
  type: ColumnType;
  /** Whether the totals row adds this column up. */
  total?: boolean;
  /** Short explanation shown as the column's tooltip and in the export's notes. */
  hint?: string;
  /** A narrow screen hides this column (it is still printed and exported). */
  secondary?: boolean;
};

export type ReportRow = {
  /** Stable identity (product id, bucket date, …). */
  id: string;
  cells: Record<string, ReportCell>;
  /** Text to show instead of the raw value (the value still decides sorting): "Week of 7 Dec 2026". */
  display?: Record<string, string>;
  /** In-app links for some cells (e.g. the product page). Not exported. */
  links?: Record<string, string>;
  /** Text shown under the first cell (SKU, code). Exported as its own column. */
  detail?: string | null;
};

export type ReportTable = {
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Totals over every row (not just one page). */
  totals: Record<string, ReportCell> | null;
  /** Label of the `detail` text, for its export column ("SKU"). */
  detailLabel?: string;
  /** How rows are ordered when the user hasn't picked a column. */
  defaultSort: { key: string; dir: "asc" | "desc" };
  emptyMessage: string;
};

export type ReportStat = {
  label: string;
  value: ReportCell;
  type: ColumnType;
  hint?: string;
  /** Change against the previous period, in percent ("12.5"), when it means something. */
  change?: string | null;
  /** Whether a rise is good news (sales) or bad (losses): picks the colour of the change. */
  upIsGood?: boolean;
  /** Draw the value as a warning (a loss, something overdue). */
  alert?: boolean;
};

export type ReportChart = {
  title: string;
  /** What the bars measure, for the axis and the screen-reader summary. */
  measure: string;
  type: "money" | "qty" | "int";
  points: { key: string; label: string; shortLabel: string; value: string }[];
};

export type ReportDocument = {
  group: string;
  view: string;
  title: string;
  description: string;
  /** "1 – 9 Dec 2026", or "As of 9 Dec 2026" for snapshots. */
  periodLabel: string;
  /** Other filters in words, for the printed and exported header ("Location: Shop floor"). */
  filters: string[];
  stats: ReportStat[];
  chart: ReportChart | null;
  table: ReportTable;
  /** How figures are worked out, and anything the reader must know. */
  notes: string[];
  currency: string;
};

// ── Formatting ──────────────────────────────────────────────────────────────

/** "1,234.5" for quantities: up to 3 decimals, no trailing zeros. */
export function formatQuantity(value: DecimalInput): string {
  const fixed = dec(value).toDecimalPlaces(3).toFixed();
  const [int, frac] = fixed.split(".");
  const negative = int.startsWith("-");
  const digits = negative ? int.slice(1) : int;
  return `${negative ? "-" : ""}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${frac ? `.${frac}` : ""}`;
}

/** A cell as the screen and the printed page show it. Empty cells are "—". */
export function formatCell(type: ColumnType, value: ReportCell): string {
  if (value === null || value === "") return "—";
  switch (type) {
    case "money":
      return formatAmount(value);
    case "qty":
      return formatQuantity(value);
    case "int":
      return Number(value).toLocaleString("en-US");
    case "percent":
      return `${dec(value).toDecimalPlaces(1).toFixed(1)}%`;
    case "date":
      return formatDateOnly(String(value));
    default:
      return String(value);
  }
}

export const isNumeric = (type: ColumnType) => type !== "text" && type !== "date";

// ── Arithmetic helpers for builders ─────────────────────────────────────────

/** part ÷ whole as a percentage string with 1 decimal ("23.4"), or null when the whole is 0. */
export function percentOf(part: DecimalInput, whole: DecimalInput): string | null {
  const w = dec(whole);
  if (w.isZero()) return null;
  return dec(part).div(w).times(100).toDecimalPlaces(1).toFixed(1);
}

/** Change from `before` to `now` in percent, or null when there was nothing before. */
export function changePercent(now: DecimalInput, before: DecimalInput): string | null {
  const b = dec(before);
  if (b.isZero()) return null;
  return dec(now).minus(b).div(b.abs()).times(100).toDecimalPlaces(1).toFixed(1);
}

/** Sum of every `total` column over all rows (money to 2 dp, quantities to 3). */
export function totalsOf(columns: ReportColumn[], rows: ReportRow[], label: { key: string; text: string }): Record<string, ReportCell> {
  const totals: Record<string, ReportCell> = { [label.key]: label.text };
  for (const c of columns) {
    if (!c.total) continue;
    const sum = rows.reduce((s, r) => (r.cells[c.key] === null || r.cells[c.key] === undefined ? s : s.plus(dec(r.cells[c.key]!))), dec(0));
    totals[c.key] = c.type === "int" ? sum.toNumber() : c.type === "money" ? sum.toFixed(2) : sum.toDecimalPlaces(3).toFixed();
  }
  return totals;
}

// ── Sorting and paging (server side, over all rows) ─────────────────────────

/** Rows sorted by a column; unknown keys fall back to the table's default. Empty values go last. */
export function sortRows(table: ReportTable, sort?: { key?: string | null; dir?: "asc" | "desc" | null }): { rows: ReportRow[]; key: string; dir: "asc" | "desc" } {
  const column = table.columns.find((c) => c.key === sort?.key);
  // A default key that isn't a column means "keep the rows in the order they were built".
  if (!column && !table.columns.some((c) => c.key === table.defaultSort.key)) return { rows: [...table.rows], key: "", dir: table.defaultSort.dir };
  const key = column ? column.key : table.defaultSort.key;
  const dir = column ? (sort?.dir ?? (isNumeric(column.type) ? "desc" : "asc")) : table.defaultSort.dir;
  const type = table.columns.find((c) => c.key === key)?.type ?? "text";
  const factor = dir === "asc" ? 1 : -1;
  const rows = [...table.rows].sort((a, b) => {
    const x = a.cells[key];
    const y = b.cells[key];
    if (x === null || x === undefined || x === "") return y === null || y === undefined || y === "" ? 0 : 1;
    if (y === null || y === undefined || y === "") return -1;
    const order = isNumeric(type) ? dec(x).comparedTo(dec(y)) : String(x).localeCompare(String(y), "en", { sensitivity: "base", numeric: true });
    return order * factor;
  });
  return { rows, key, dir };
}
