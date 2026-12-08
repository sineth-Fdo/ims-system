import "server-only";
import { Workbook, type Alignment, type Borders, type Cell, type Fill, type Font } from "exceljs";

/**
 * Excel (.xlsx) files for report exports, written with exceljs.
 *
 * Callers describe a sheet as plain rows of typed cells (XlsxSheet) and this module turns it into
 * a workbook: numbers become real numbers with number formats (so Excel can add them up), dates
 * real dates, the table header frozen, filterable and repeated on every printed page.
 *
 * Text is always written as a string value, never as a formula, so text from the database (a
 * product called "=HYPERLINK(…)") can't run as a formula when the file is opened (formula
 * injection). Characters XML can't carry are removed so the file always opens.
 */

export type XlsxKind = "text" | "money" | "qty" | "int" | "percent" | "date";
export type XlsxStyle = "normal" | "bold" | "header" | "title" | "note";

export type XlsxCell = {
  /** Numbers as decimal strings ("1234.50") or numbers; percent as "12.5" (= 12.5 %); dates as "YYYY-MM-DD". */
  value: string | number | null;
  kind?: XlsxKind;
  style?: XlsxStyle;
};

export type XlsxSheet = {
  name: string;
  rows: (XlsxCell | null)[][];
  /** Character widths per column. */
  columnWidths?: number[];
  /** 1-based row of the table header: frozen, filterable, repeated on every printed page. */
  headerRow?: number;
  /** Number of columns the header's filter spans. */
  headerColumns?: number;
  /** 1-based last row the filter covers (the data rows; totals and notes stay out). Default: the last row. */
  lastDataRow?: number;
};

export type XlsxWorkbook = { sheets: XlsxSheet[]; title?: string; creator?: string; created?: Date };

export const NUMBER_FORMATS = { money: "#,##0.00", qty: "#,##0.0##", int: "#,##0", percent: "0.0%", date: "d mmm yyyy" } as const;

// ── Values ──────────────────────────────────────────────────────────────────

// Characters XML 1.0 can't carry (control characters, unpaired surrogates, U+FFFE/FFFF).
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function cleanText(text: string): string {
  return text.replace(INVALID_XML, "");
}

/** "12.5" (%) → "0.125", exactly (no float rounding): moves the decimal point two places left. */
export function percentToFraction(value: string): string {
  const negative = value.startsWith("-");
  const [int, frac = ""] = (negative ? value.slice(1) : value).split(".");
  const digits = int.padStart(3, "0") + frac;
  const point = digits.length - frac.length - 2;
  const out = `${digits.slice(0, point).replace(/^0+(?=\d)/, "")}.${digits.slice(point)}`.replace(/\.?0+$/, "") || "0";
  return negative && out !== "0" ? `-${out}` : out;
}

/** Excel sheet names: at most 31 characters, none of : \ / ? * [ ], unique (case-insensitive) in the workbook. */
export function sheetName(name: string, taken: Set<string>): string {
  const base = name.replace(/[:\\/?*[\]]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Sheet";
  let candidate = base;
  for (let i = 2; taken.has(candidate.toLowerCase()); i++) candidate = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

const NUMBER = /^-?\d+(\.\d+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The value and number format a cell is written with. */
export function cellValue(cell: XlsxCell): { value: string | number | Date | null; numFmt?: string } {
  const raw = cell.value;
  if (raw === null || raw === "") return { value: null };
  const kind = cell.kind ?? "text";
  const text = String(raw);
  if (kind === "date" && DATE.test(text)) {
    // Midnight UTC: exceljs turns a Date into Excel's day number from the UTC epoch, so this is a whole day.
    return { value: new Date(Date.UTC(Number(text.slice(0, 4)), Number(text.slice(5, 7)) - 1, Number(text.slice(8, 10)))), numFmt: NUMBER_FORMATS.date };
  }
  if (kind !== "text" && kind !== "date" && NUMBER.test(text)) {
    if (kind === "percent") return { value: Number(percentToFraction(text)), numFmt: NUMBER_FORMATS.percent };
    const numFmt = kind === "money" ? NUMBER_FORMATS.money : kind === "qty" && text.includes(".") ? NUMBER_FORMATS.qty : NUMBER_FORMATS.int;
    return { value: Number(text), numFmt };
  }
  return { value: cleanText(text) };
}

// ── Styles ──────────────────────────────────────────────────────────────────

const GREY_LINE = { style: "thin", color: { argb: "FF808080" } } as const;
const STYLES: Record<XlsxStyle, { font?: Partial<Font>; fill?: Fill; border?: Partial<Borders>; alignment?: Partial<Alignment> }> = {
  normal: {},
  bold: { font: { bold: true }, border: { top: GREY_LINE } },
  header: {
    font: { bold: true },
    fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F2F2" } },
    border: { bottom: GREY_LINE },
    alignment: { vertical: "top", wrapText: true },
  },
  title: { font: { bold: true, size: 14 } },
  note: { font: { italic: true, size: 10, color: { argb: "FF595959" } } },
};

function styleCell(target: Cell, cell: XlsxCell, numFmt: string | undefined) {
  const style = STYLES[cell.style ?? "normal"];
  if (style.font) target.font = style.font;
  if (style.fill) target.fill = style.fill;
  if (style.border) target.border = style.border;
  if (numFmt) {
    target.numFmt = numFmt;
    target.alignment = { horizontal: "right" };
  } else if (style.alignment) {
    target.alignment = style.alignment;
  }
}

// ── Workbook ────────────────────────────────────────────────────────────────

export function toWorkbook(book: XlsxWorkbook): Workbook {
  if (!book.sheets.length) throw new Error("A workbook needs at least one sheet");
  const workbook = new Workbook();
  workbook.created = book.created ?? new Date();
  if (book.title) workbook.title = cleanText(book.title);
  if (book.creator) workbook.creator = cleanText(book.creator);

  const taken = new Set<string>();
  for (const sheet of book.sheets) {
    const header = sheet.headerRow;
    const ws = workbook.addWorksheet(sheetName(sheet.name, taken), {
      views: header ? [{ state: "frozen", ySplit: header, topLeftCell: `A${header + 1}`, activeCell: `A${header + 1}` }] : [],
      pageSetup: {
        paperSize: 9, // A4
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
        ...(header ? { printTitlesRow: `${header}:${header}` } : {}),
      },
    });
    sheet.columnWidths?.forEach((w, i) => {
      ws.getColumn(i + 1).width = Math.max(4, Math.min(80, w));
    });
    sheet.rows.forEach((row, r) => {
      row.forEach((cell, c) => {
        if (!cell) return;
        const { value, numFmt } = cellValue(cell);
        if (value === null && (cell.style ?? "normal") === "normal") return;
        const target = ws.getCell(r + 1, c + 1);
        target.value = value;
        styleCell(target, cell, numFmt);
      });
    });
    if (header && sheet.headerColumns) {
      const lastRow = Math.max(sheet.lastDataRow ?? sheet.rows.length, header);
      ws.autoFilter = { from: { row: header, column: 1 }, to: { row: lastRow, column: sheet.headerColumns } };
    }
  }
  return workbook;
}

/** The .xlsx file's bytes. */
export async function buildXlsx(book: XlsxWorkbook): Promise<Buffer> {
  const data = await toWorkbook(book).xlsx.writeBuffer();
  return Buffer.from(data);
}
