import { describe, expect, it } from "vitest";
import { Workbook } from "exceljs";
import { resolvePermissions, type PermissionKey } from "@/lib/permissions";
import {
  bucketEnd,
  bucketLabel,
  bucketShortLabel,
  bucketStart,
  defaultGrouping,
  effectiveGrouping,
  matchPreset,
  MAX_PERIOD_DAYS,
  periodBounds,
  periodBuckets,
  periodDays,
  periodLabel,
  presetPeriod,
  previousPeriod,
  resolvePeriod,
} from "@/lib/reports/period";
import { changePercent, formatCell, formatQuantity, percentOf, sortRows, totalsOf, type ReportDocument, type ReportTable } from "@/lib/reports/table";
import { canSeeView, findReport, REPORT_GROUPS, visibleViews } from "@/lib/reports/catalog";
import { reportFileName, reportToXlsx } from "@/lib/reports/export";
import { withParams } from "@/lib/reports/url";
import { reportQuery } from "@/lib/validations/reports";
import { buildXlsx, cellValue, cleanText, percentToFraction, sheetName } from "@/lib/xlsx";

// Wednesday 9 December 2026.
const TODAY = "2026-12-09";

describe("report periods (RPT-05)", () => {
  it("builds presets from the shop's today, weeks starting on Monday", () => {
    expect(presetPeriod("today", TODAY)).toEqual({ from: TODAY, to: TODAY });
    expect(presetPeriod("yesterday", TODAY)).toEqual({ from: "2026-12-08", to: "2026-12-08" });
    expect(presetPeriod("this_week", TODAY)).toEqual({ from: "2026-12-07", to: TODAY });
    expect(presetPeriod("last_week", TODAY)).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(presetPeriod("last_7", TODAY)).toEqual({ from: "2026-12-03", to: TODAY });
    expect(presetPeriod("this_month", TODAY)).toEqual({ from: "2026-12-01", to: TODAY });
    expect(presetPeriod("last_month", TODAY)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(presetPeriod("last_30", TODAY)).toEqual({ from: "2026-11-10", to: TODAY });
    expect(presetPeriod("this_year", TODAY)).toEqual({ from: "2026-01-01", to: TODAY });
    expect(presetPeriod("last_year", TODAY)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("handles month ends, leap years and a Sunday today", () => {
    expect(presetPeriod("last_month", "2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(presetPeriod("last_month", "2028-03-15")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(presetPeriod("last_month", "2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(presetPeriod("this_week", "2026-12-13")).toEqual({ from: "2026-12-07", to: "2026-12-13" }); // Sunday
  });

  it("recognises which preset a period is", () => {
    expect(matchPreset({ from: "2026-12-01", to: TODAY }, TODAY)).toBe("this_month");
    expect(matchPreset({ from: "2026-12-02", to: TODAY }, TODAY)).toBeNull();
  });

  it("counts days inclusively and finds the period just before", () => {
    expect(periodDays({ from: TODAY, to: TODAY })).toBe(1);
    expect(periodDays({ from: "2026-12-01", to: "2026-12-31" })).toBe(31);
    expect(previousPeriod({ from: "2026-12-01", to: "2026-12-09" })).toEqual({ from: "2026-11-22", to: "2026-11-30" });
  });

  it("resolves requests: default, swapped, open-ended, invalid and too long", () => {
    expect(resolvePeriod({}, TODAY)).toEqual({ from: "2026-12-01", to: TODAY, shortened: false });
    expect(resolvePeriod({ from: "2026-12-05", to: "2026-12-01" }, TODAY)).toEqual({ from: "2026-12-01", to: "2026-12-05", shortened: false });
    expect(resolvePeriod({ from: "2026-11-15" }, TODAY)).toEqual({ from: "2026-11-15", to: TODAY, shortened: false });
    expect(resolvePeriod({ to: "2026-10-20" }, TODAY)).toEqual({ from: "2026-10-01", to: "2026-10-20", shortened: false });
    expect(resolvePeriod({ from: "not-a-date", to: "2026-13-40" }, TODAY)).toEqual({ from: "2026-12-01", to: TODAY, shortened: false });
    const long = resolvePeriod({ from: "2010-01-01", to: TODAY }, TODAY);
    expect(long.shortened).toBe(true);
    expect(long.to).toBe(TODAY);
    expect(periodDays(long)).toBe(MAX_PERIOD_DAYS);
  });

  it("picks a grouping by length and coarsens one that would draw too many bars", () => {
    expect(defaultGrouping({ from: "2026-11-01", to: "2026-12-31" })).toBe("day");
    expect(defaultGrouping({ from: "2026-07-02", to: "2026-12-31" })).toBe("week"); // 183 days
    expect(defaultGrouping({ from: "2026-07-01", to: "2026-12-31" })).toBe("month");
    expect(defaultGrouping({ from: "2026-01-01", to: "2026-12-31" })).toBe("month");
    expect(effectiveGrouping({ from: "2026-01-01", to: "2026-12-31" }, "day")).toBe("day"); // 365 ≤ 400
    expect(effectiveGrouping({ from: "2022-01-01", to: "2026-12-31" }, "day")).toBe("week");
    expect(effectiveGrouping({ from: "2022-01-01", to: "2026-12-31" }, "week")).toBe("week");
  });

  it("splits a period into buckets, including the partial first and last ones", () => {
    expect(bucketStart(TODAY, "week")).toBe("2026-12-07");
    expect(bucketStart(TODAY, "month")).toBe("2026-12-01");
    expect(bucketEnd("2026-02-01", "month")).toBe("2026-02-28");
    expect(bucketEnd("2026-12-07", "week")).toBe("2026-12-13");
    expect(periodBuckets({ from: "2026-12-01", to: "2026-12-03" }, "day")).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(periodBuckets({ from: "2026-12-01", to: TODAY }, "week")).toEqual(["2026-11-30", "2026-12-07"]);
    expect(periodBuckets({ from: "2026-11-15", to: "2027-01-02" }, "month")).toEqual(["2026-11-01", "2026-12-01", "2027-01-01"]);
  });

  it("labels buckets and periods", () => {
    expect(bucketLabel("2026-12-01", "month")).toBe("Dec 2026");
    expect(bucketLabel("2026-12-07", "week")).toBe("Week of 7 Dec 2026");
    expect(bucketLabel(TODAY, "day")).toBe("9 Dec 2026");
    expect(bucketShortLabel(TODAY, "day")).toBe("9 Dec");
    expect(bucketShortLabel("2026-12-01", "month")).toBe("Dec 26");
    expect(periodLabel({ from: TODAY, to: TODAY })).toBe("9 Dec 2026");
    expect(periodLabel({ from: "2026-12-01", to: TODAY })).toBe("1 Dec 2026 – 9 Dec 2026");
  });

  it("turns shop days into UTC instants in the shop's timezone", () => {
    // Colombo is UTC+05:30: the shop's 9 Dec starts at 18:30 UTC on 8 Dec.
    expect(periodBounds({ from: TODAY, to: TODAY }, "Asia/Colombo")).toEqual({
      start: new Date("2026-12-08T18:30:00Z"),
      end: new Date("2026-12-09T18:30:00Z"),
    });
    // New York changes to daylight time on 8 Mar 2026: that day is 23 hours long.
    const dst = periodBounds({ from: "2026-03-08", to: "2026-03-08" }, "America/New_York");
    expect(dst.start).toEqual(new Date("2026-03-08T05:00:00Z"));
    expect(dst.end.getTime() - dst.start.getTime()).toBe(23 * 3_600_000);
  });
});

describe("report tables", () => {
  const table: ReportTable = {
    columns: [
      { key: "name", label: "Product", type: "text" },
      { key: "qty", label: "Qty", type: "qty", total: true },
      { key: "value", label: "Value", type: "money", total: true },
      { key: "count", label: "Sales", type: "int", total: true },
    ],
    rows: [
      { id: "a", cells: { name: "apple", qty: "2.5", value: "100.10", count: 2 } },
      { id: "b", cells: { name: "Banana", qty: "10", value: null, count: 1 } },
      { id: "c", cells: { name: "cherry 10", qty: "0.125", value: "-5", count: 4 } },
      { id: "d", cells: { name: "cherry 9", qty: "1", value: "900", count: 0 } },
    ],
    totals: null,
    defaultSort: { key: "value", dir: "desc" },
    emptyMessage: "Nothing",
  };
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

  it("sorts numbers exactly and text naturally, with empty values last", () => {
    expect(ids(sortRows(table).rows)).toEqual(["d", "a", "c", "b"]);
    expect(ids(sortRows(table, { key: "value", dir: "asc" }).rows)).toEqual(["c", "a", "d", "b"]);
    expect(ids(sortRows(table, { key: "name" }).rows)).toEqual(["a", "b", "d", "c"]); // asc by default, "cherry 9" before "cherry 10"
    expect(sortRows(table, { key: "qty" }).dir).toBe("desc"); // numbers default to largest first
    expect(sortRows(table, { key: "nope" }).key).toBe("value");
  });

  it("keeps the built order when the default sort isn't a column", () => {
    const built = { ...table, defaultSort: { key: "_built", dir: "asc" as const } };
    expect(ids(sortRows(built).rows)).toEqual(["a", "b", "c", "d"]);
  });

  it("totals money to 2 dp, quantities to 3 and counts as numbers, skipping empty cells", () => {
    expect(totalsOf(table.columns, table.rows, { key: "name", text: "Total" })).toEqual({ name: "Total", qty: "13.625", value: "995.10", count: 7 });
  });

  it("formats cells for the screen and print", () => {
    expect(formatCell("money", "1234567.5")).toBe("1,234,567.50");
    expect(formatCell("qty", "1234.500")).toBe("1,234.5");
    expect(formatCell("int", 12345)).toBe("12,345");
    expect(formatCell("percent", "12.345")).toBe("12.3%");
    expect(formatCell("date", "2026-12-08")).toBe("8 Dec 2026");
    expect(formatCell("money", null)).toBe("—");
    expect(formatQuantity("-1234.0005")).toBe("-1,234.001");
  });

  it("works out percentages without dividing by zero", () => {
    expect(percentOf("25", "200")).toBe("12.5");
    expect(percentOf("25", "0")).toBeNull();
    expect(changePercent("150", "100")).toBe("50.0");
    expect(changePercent("50", "-100")).toBe("150.0"); // from a negative base, improvement is positive
    expect(changePercent("10", "0")).toBeNull();
  });
});

describe("report catalog and access (RPT-07)", () => {
  const subject = (keys: PermissionKey[]) => ({ roleKey: "custom", permissions: resolvePermissions("custom", keys) });

  it("needs the reports permission and the module's view permission", () => {
    const sales = REPORT_GROUPS.find((g) => g.key === "sales")!;
    expect(visibleViews(subject(["sales.view"]), sales)).toEqual([]);
    expect(visibleViews(subject(["reports.operational"]), sales)).toEqual([]);
    const cashier = visibleViews(subject(["reports.operational", "sales.view"]), sales).map((v) => v.key);
    expect(cashier).not.toContain("customers");
    expect(cashier).toContain("summary");
  });

  it("keeps stock valuation and the financial group behind reports.financial", () => {
    const found = findReport("stock", "valuation")!;
    expect(canSeeView(subject(["reports.operational", "inventory.view"]), found.group, found.view)).toBe(false);
    expect(canSeeView(subject(["reports.operational", "reports.financial", "inventory.view"]), found.group, found.view)).toBe(true);
    const profit = findReport("financial", "profit")!;
    expect(canSeeView(subject(["reports.operational", "sales.view"]), profit.group, profit.view)).toBe(false);
  });

  it("falls back to the first view and rejects unknown groups", () => {
    expect(findReport("sales", "nope")?.view.key).toBe("summary");
    expect(findReport("payroll")).toBeNull();
  });

  it("reads query strings leniently", () => {
    const q = reportQuery.parse({ from: "2026-12-01", to: "rubbish", group: "fortnight", page: "-3", pageSize: "100000", dir: "sideways" });
    expect(q.from).toBe("2026-12-01");
    expect(q.page).toBe(1);
    expect(q.pageSize).toBe(50);
    expect(q.group).toBeUndefined();
  });

  it("builds links that keep the other filters", () => {
    expect(withParams("/reports/sales", { from: "2026-12-01", q: "milk" }, { q: null, view: "products" })).toBe("/reports/sales?from=2026-12-01&view=products");
  });
});

// ── Excel ─────────────────────────────────────────────────────────────────────

/** Opens an .xlsx file the way Excel would read it back. */
async function open(file: Buffer) {
  const workbook = new Workbook();
  await workbook.xlsx.load(file as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  return workbook;
}

describe("xlsx writer", () => {
  it("converts values exactly", () => {
    expect(percentToFraction("12.5")).toBe("0.125");
    expect(percentToFraction("100")).toBe("1");
    expect(percentToFraction("0.1")).toBe("0.001");
    expect(percentToFraction("-3.25")).toBe("-0.0325");
    expect(percentToFraction("0")).toBe("0");
    expect(percentToFraction("-0.0")).toBe("0");
    expect(cleanText("a\u0001b\uFFFEc")).toBe("abc");
    expect(cellValue({ value: "1234.50", kind: "money" })).toEqual({ value: 1234.5, numFmt: "#,##0.00" });
    expect(cellValue({ value: "2.5", kind: "qty" })).toEqual({ value: 2.5, numFmt: "#,##0.0##" });
    expect(cellValue({ value: "3", kind: "qty" })).toEqual({ value: 3, numFmt: "#,##0" });
    expect(cellValue({ value: "14.3", kind: "percent" })).toEqual({ value: 0.143, numFmt: "0.0%" });
    expect(cellValue({ value: "2026-12-08", kind: "date" })).toEqual({ value: new Date("2026-12-08T00:00:00Z"), numFmt: "d mmm yyyy" });
    expect(cellValue({ value: "n/a", kind: "money" })).toEqual({ value: "n/a" }); // not a number: kept as text
    expect(cellValue({ value: null, kind: "money" })).toEqual({ value: null });
  });

  it("makes sheet names Excel accepts", () => {
    const taken = new Set<string>();
    expect(sheetName("Sales: by product / brand [all]", taken)).toBe("Sales  by product   brand  all");
    expect(sheetName("A".repeat(40), taken)).toHaveLength(31);
    expect(sheetName("Sheet", taken)).toBe("Sheet");
    expect(sheetName("sheet", taken)).toBe("sheet 2");
    expect(sheetName("''", taken)).toBe("Sheet 3"); // "sheet 2" is taken (names are case-insensitive)
  });

  it("writes typed cells, a frozen filterable header and print titles, and never a formula", async () => {
    const file = await buildXlsx({
      created: new Date("2026-12-09T10:00:00Z"),
      creator: "Owner",
      sheets: [
        {
          name: "Report",
          headerRow: 1,
          headerColumns: 3,
          lastDataRow: 2,
          columnWidths: [20, 12, 10],
          rows: [
            [{ value: "Name", style: "header" }, { value: "Amount", style: "header" }, { value: "Share", style: "header" }],
            [{ value: '=HYPERLINK("http://x")' }, { value: "1234.50", kind: "money" }, { value: "12.5", kind: "percent" }],
            [{ value: "Total", style: "bold" }, { value: "1234.50", kind: "money", style: "bold" }, { value: "2026-12-08", kind: "date" }],
          ],
        },
      ],
    });
    expect(file.subarray(0, 2).toString()).toBe("PK");
    const ws = (await open(file)).getWorksheet("Report")!;
    const injected = ws.getCell("A2");
    expect(injected.value).toBe('=HYPERLINK("http://x")');
    expect(injected.formula).toBeUndefined();
    expect(ws.getCell("B2").value).toBe(1234.5);
    expect(ws.getCell("B2").numFmt).toBe("#,##0.00");
    expect(ws.getCell("C2").value).toBe(0.125);
    expect(ws.getCell("C2").numFmt).toBe("0.0%");
    expect((ws.getCell("C3").value as Date).toISOString()).toBe("2026-12-08T00:00:00.000Z");
    expect(ws.getCell("A1").font?.bold).toBe(true);
    expect(ws.getCell("A3").font?.bold).toBe(true);
    expect(ws.autoFilter).toBe("A1:C2");
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(ws.pageSetup).toMatchObject({ orientation: "landscape", printTitlesRow: "1:1" });
    expect(ws.getColumn(1).width).toBe(20);
  });

  it("refuses an empty workbook", async () => {
    await expect(buildXlsx({ sheets: [] })).rejects.toThrow();
  });
});

describe("report export layout", () => {
  const doc: ReportDocument = {
    group: "sales",
    view: "products",
    title: "Sales by product",
    description: "",
    periodLabel: "1 Dec 2026 – 9 Dec 2026",
    filters: ["Search: tea"],
    stats: [{ label: "Net sales", value: "300.00", type: "money" }],
    chart: null,
    table: {
      columns: [
        { key: "name", label: "Product", type: "text" },
        { key: "qty", label: "Qty", type: "qty", total: true },
        { key: "net", label: "Net sales", type: "money", total: true },
      ],
      rows: [
        { id: "1", cells: { name: "Tea", qty: "2", net: "200.00" }, detail: "TEA-1", links: { name: "/products/1" } },
        { id: "2", cells: { name: "Café ☕", qty: "1.5", net: "100.00" }, detail: "CAF-2" },
      ],
      totals: { name: "Total", qty: "3.5", net: "300.00" },
      detailLabel: "SKU",
      defaultSort: { key: "net", dir: "desc" },
      emptyMessage: "No sales",
    },
    notes: ["Net sales include tax."],
    currency: "LKR",
  };

  it("names files after the report and its days", () => {
    expect(reportFileName(doc, "2026-12-01", TODAY)).toBe("sales-products-2026-12-01_to_2026-12-09.xlsx");
    expect(reportFileName(doc, TODAY, TODAY)).toBe("sales-products-2026-12-09.xlsx");
    expect(reportFileName({ ...doc, periodLabel: "As of 9 Dec 2026" }, "2026-12-01", TODAY)).toBe("sales-products-2026-12-09.xlsx");
  });

  it("lays out title, summary, a filterable table with a detail column, totals and notes", async () => {
    const book = reportToXlsx(doc, doc.table.rows, { shopName: "Corner Shop", generatedAt: "9 Dec 2026, 10:00", generatedBy: "Owner" });
    const [sheet] = book.sheets;
    const values = sheet.rows.map((r) => r.map((c) => c?.value ?? null));
    const header = sheet.headerRow!;
    expect(values[header - 1]).toEqual(["Product", "SKU", "Qty", "Net sales"]);
    expect(values[header]).toEqual(["Tea", "TEA-1", "2", "200.00"]);
    expect(values[header + 1]).toEqual(["Café ☕", "CAF-2", "1.5", "100.00"]);
    expect(values[header + 2]).toEqual(["Total", null, "3.5", "300.00"]);
    expect(sheet.lastDataRow).toBe(header + 2);
    expect(sheet.headerColumns).toBe(4);
    expect(values.flat()).toContain("Net sales include tax.");
    expect(values.flat()).toContain("Corner Shop · 1 Dec 2026 – 9 Dec 2026 · amounts in LKR");
    const ws = (await open(await buildXlsx(book))).worksheets[0];
    expect(ws.name).toBe("Sales by product");
    expect(ws.getCell(header + 2, 1).value).toBe("Café ☕");
    expect(ws.getCell(header + 3, 3).value).toBe(3.5);
  });

  it("says so when there are no rows, without a totals row", () => {
    const book = reportToXlsx({ ...doc, table: { ...doc.table, rows: [] } }, [], { shopName: "S", generatedAt: "now", generatedBy: "Owner" });
    const values = book.sheets[0].rows.map((r) => r.map((c) => c?.value ?? null));
    expect(values.flat()).toContain("No sales");
    expect(values.flat()).not.toContain("Total");
  });
});
