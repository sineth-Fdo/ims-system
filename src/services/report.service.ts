import "server-only";
import { NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { canSeeView, findReport, type ReportGroupKey } from "@/lib/reports/catalog";
import { GROUPING_LABELS, periodLabel } from "@/lib/reports/period";
import type { ReportDocument } from "@/lib/reports/table";
import type { ReportQuery } from "@/lib/validations/reports";
import { getAllSettings } from "@/services/settings.service";
import { reportScope, type ReportBody, type ReportScope } from "./report-support";
import {
  salesByBrandReport,
  salesByCategoryReport,
  salesByCustomerReport,
  salesByPaymentReport,
  salesByProductReport,
  salesByStaffReport,
  salesSummaryReport,
} from "./sales-report.service";
import { purchasesByProductReport, purchasesBySupplierReport, purchaseSummaryReport } from "./purchase-report.service";
import { damagedStockReport, slowMovingReport, stockMovementReport, stockValuationReport } from "./stock-report.service";
import { balancesReport, cashReport, profitReport } from "./financial-report.service";

/**
 * The one entry point for reports: the report pages, the printed pages and the Excel export all
 * call buildReport, so they always show the same figures under the same permission checks.
 */
const BUILDERS: Record<ReportGroupKey, Record<string, (scope: ReportScope) => Promise<ReportBody>>> = {
  sales: {
    summary: salesSummaryReport,
    products: salesByProductReport,
    categories: salesByCategoryReport,
    brands: salesByBrandReport,
    customers: salesByCustomerReport,
    staff: salesByStaffReport,
    payments: salesByPaymentReport,
  },
  purchases: { summary: purchaseSummaryReport, suppliers: purchasesBySupplierReport, products: purchasesByProductReport },
  stock: { valuation: stockValuationReport, movement: stockMovementReport, damaged: damagedStockReport, slow: slowMovingReport },
  financial: { profit: profitReport, cash: cashReport, balances: balancesReport },
};

export async function buildReport(user: PermissionSubject, groupKey: string, query: ReportQuery, now = new Date()): Promise<ReportDocument> {
  const found = findReport(groupKey, query.view);
  if (!found) throw new NotFoundError("Report");
  const { group, view } = found;
  if (!canSeeView(user, group, view)) {
    for (const permission of [...group.permissions, ...(view.permissions ?? [])]) requirePermission(user, permission);
  }
  const settings = await getAllSettings();
  const scope = reportScope(user, { ...query, view: view.key }, settings, now);
  const body = await BUILDERS[group.key][view.key](scope);

  const filters: string[] = [];
  if (view.filters.includes("grouping")) {
    const requested = query.group;
    filters.push(
      requested && requested !== scope.grouping
        ? `${GROUPING_LABELS[scope.grouping]} (too many ${requested}s to show each one)`
        : GROUPING_LABELS[scope.grouping],
    );
  }
  filters.push(...(body.filters ?? []));
  const notes = [...body.notes];
  if (view.filters.includes("period") && scope.period.shortened) notes.unshift("The period was shortened to the most recent 5 years.");

  return {
    group: group.key,
    view: view.key,
    title: view.heading,
    description: view.description,
    periodLabel: body.periodLabel ?? periodLabel(scope.period),
    filters,
    stats: body.stats,
    chart: body.chart,
    table: body.table,
    notes,
    currency: scope.currency,
  };
}

/** The period a report ran for (the page shows it in the period picker). */
export async function reportPeriod(user: PermissionSubject, query: ReportQuery, now = new Date()) {
  const settings = await getAllSettings();
  const scope = reportScope(user, query, settings, now);
  return { from: scope.period.from, to: scope.period.to, today: scope.today, grouping: scope.grouping };
}
