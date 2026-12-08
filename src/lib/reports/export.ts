import type { XlsxCell, XlsxKind, XlsxSheet, XlsxWorkbook } from "@/lib/xlsx";
import { formatCell, type ReportCell, type ReportColumn, type ReportDocument, type ReportRow } from "./table";

/**
 * A report as an Excel workbook: a title block (shop, period, filters, who exported it and when),
 * the summary figures, then the table with a frozen, filterable header and a totals row, then the
 * notes. Numbers are real numbers with number formats (never text), so they can be added up and
 * charted in Excel; links and on-screen-only decoration are left out.
 */
export type ExportMeta = { shopName: string; generatedAt: string; generatedBy: string };

const kindOf = (type: ReportColumn["type"]): XlsxKind => type;

function cellFor(column: ReportColumn, row: ReportRow | null, value: ReportCell, bold = false): XlsxCell {
  const style = bold ? "bold" : "normal";
  const display = row?.display?.[column.key];
  if (display !== undefined) return { value: display, kind: "text", style };
  if (value === null || value === undefined) return { value: null, style };
  return { value, kind: kindOf(column.type), style };
}

/** Rough display width of a column, for the column widths. */
function widthOf(column: ReportColumn, rows: ReportRow[]): number {
  let width = column.label.length;
  for (const r of rows.slice(0, 500)) {
    const text = r.display?.[column.key] ?? formatCell(column.type, r.cells[column.key] ?? null);
    width = Math.max(width, text.length);
  }
  return Math.min(60, width + 2);
}

export function reportFileName(doc: Pick<ReportDocument, "group" | "view" | "periodLabel">, from: string, to: string): string {
  const range = doc.periodLabel.startsWith("As of") ? to : from === to ? from : `${from}_to_${to}`;
  return `${doc.group}-${doc.view}-${range}.xlsx`;
}

/** The workbook for a report. `rows` are the table rows in the order to export (sorted as on screen). */
export function reportToXlsx(doc: ReportDocument, rows: ReportRow[], meta: ExportMeta): XlsxWorkbook {
  const [first, ...rest] = doc.table.columns;
  const hasDetail = !!doc.table.detailLabel;
  const sheetRows: (XlsxCell | null)[][] = [];
  const text = (value: string, style: XlsxCell["style"] = "normal"): XlsxCell => ({ value, kind: "text", style });

  sheetRows.push([text(doc.title, "title")]);
  sheetRows.push([text(`${meta.shopName} · ${doc.periodLabel} · amounts in ${doc.currency}`)]);
  if (doc.filters.length) sheetRows.push([text(doc.filters.join(" · "))]);
  sheetRows.push([text(`Exported ${meta.generatedAt} by ${meta.generatedBy}`, "note")]);
  sheetRows.push([]);

  if (doc.stats.length) {
    sheetRows.push([text("Summary", "bold")]);
    for (const s of doc.stats) {
      sheetRows.push([text(s.label), s.value === null ? { value: null } : { value: s.value, kind: s.type === "text" ? "text" : s.type }, s.hint ? text(s.hint, "note") : null]);
    }
    sheetRows.push([]);
  }

  const columns = [first, ...rest];
  const header: XlsxCell[] = [text(first.label, "header"), ...(hasDetail ? [text(doc.table.detailLabel!, "header")] : []), ...rest.map((c) => text(c.label, "header"))];
  sheetRows.push(header);
  const headerRow = sheetRows.length;

  for (const r of rows) {
    sheetRows.push([cellFor(first, r, r.cells[first.key] ?? null), ...(hasDetail ? [text(r.detail ?? "")] : []), ...rest.map((c) => cellFor(c, r, r.cells[c.key] ?? null))]);
  }
  const lastDataRow = sheetRows.length;
  if (!rows.length) sheetRows.push([text(doc.table.emptyMessage, "note")]);
  if (doc.table.totals && rows.length) {
    const t = doc.table.totals;
    sheetRows.push([
      cellFor(first, null, t[first.key] ?? null, true),
      ...(hasDetail ? [{ value: null, style: "bold" } as XlsxCell] : []),
      ...rest.map((c) => cellFor(c, null, t[c.key] ?? null, true)),
    ]);
  }

  if (doc.notes.length) {
    sheetRows.push([]);
    for (const n of doc.notes) sheetRows.push([text(n, "note")]);
  }

  const widths = [Math.max(widthOf(first, rows), 18), ...(hasDetail ? [Math.max(12, Math.min(30, Math.max(...rows.slice(0, 500).map((r) => (r.detail ?? "").length), 0) + 2))] : []), ...rest.map((c) => widthOf(c, rows))];
  const sheet: XlsxSheet = { name: doc.title, rows: sheetRows, columnWidths: widths, headerRow, headerColumns: columns.length + (hasDetail ? 1 : 0), lastDataRow };
  return { sheets: [sheet], title: `${doc.title} · ${doc.periodLabel}`, creator: meta.generatedBy };
}
