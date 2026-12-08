import type { PermissionKey } from "@/lib/permissions/keys";
import type { PermissionSubject } from "@/lib/permissions";

/**
 * Every report, in one place: the reports hub, the report pages, the printed pages and the Excel
 * export all read this, so a report's name, filters and permissions can't drift apart.
 *
 * Access (RPT-07): a report needs `reports.operational` (or `reports.financial` for the
 * financial ones) **and** the view permission of the module its figures come from, so a stock
 * manager sees stock and purchase reports but not the takings. Cost and profit columns inside
 * operational reports additionally need `reports.financial`.
 */
export type ReportFilter = "period" | "grouping" | "search" | "location" | "days" | "asOf";

export type ReportViewDef = {
  key: string;
  /** Tab label. */
  title: string;
  /** Printed / exported document title. */
  heading: string;
  description: string;
  filters: ReportFilter[];
  /** Needed on top of the group's permissions. */
  permissions?: PermissionKey[];
};

export type ReportGroupDef = {
  key: "sales" | "purchases" | "stock" | "financial";
  title: string;
  description: string;
  permissions: PermissionKey[];
  views: ReportViewDef[];
};

export const REPORT_GROUPS: ReportGroupDef[] = [
  {
    key: "sales",
    title: "Sales reports",
    description: "Takings, returns and tax by day, week or month; best sellers; sales by customer, staff member and payment method.",
    permissions: ["reports.operational", "sales.view"],
    views: [
      { key: "summary", title: "Sales summary", heading: "Sales summary", description: "Sales, returns, tax and net sales over time.", filters: ["period", "grouping"] },
      { key: "products", title: "By product", heading: "Sales by product", description: "Quantity and value sold per product, after returns.", filters: ["period", "search"] },
      { key: "categories", title: "By category", heading: "Sales by category", description: "Sales per product category.", filters: ["period"] },
      { key: "brands", title: "By brand", heading: "Sales by brand", description: "Sales per brand.", filters: ["period"] },
      { key: "customers", title: "By customer", heading: "Sales by customer", description: "Sales per registered customer; walk-in sales together.", filters: ["period", "search"], permissions: ["customers.view"] },
      { key: "staff", title: "By staff member", heading: "Sales by staff member", description: "Sales, discounts and returns per cashier.", filters: ["period"] },
      { key: "payments", title: "By payment method", heading: "Takings by payment method", description: "Money taken at the till and from customers on account, less refunds.", filters: ["period"] },
    ],
  },
  {
    key: "purchases",
    title: "Purchase reports",
    description: "Goods received and returned, by period, supplier and product.",
    permissions: ["reports.operational", "purchases.view"],
    views: [
      { key: "summary", title: "Purchase summary", heading: "Purchase summary", description: "Purchases received and returns to suppliers over time.", filters: ["period", "grouping"] },
      { key: "suppliers", title: "By supplier", heading: "Purchases by supplier", description: "Bought, returned and paid per supplier, and what is owed now.", filters: ["period", "search"] },
      { key: "products", title: "By product", heading: "Purchases by product", description: "Quantity and landed cost received per product.", filters: ["period", "search"] },
    ],
  },
  {
    key: "stock",
    title: "Stock reports",
    description: "Stock value, movement in and out, damaged stock and slow-moving stock.",
    permissions: ["reports.operational", "inventory.view"],
    views: [
      {
        key: "valuation",
        title: "Stock valuation",
        heading: "Stock valuation",
        description: "Quantity and value of stock at average cost, today or on a past date.",
        filters: ["asOf", "search"],
        permissions: ["reports.financial"],
      },
      { key: "movement", title: "Stock movement", heading: "Stock movement", description: "Opening quantity, what came in and went out, and closing quantity per product.", filters: ["period", "location", "search"] },
      { key: "damaged", title: "Damaged stock", heading: "Damaged stock", description: "Damaged stock on hand, and what was damaged and written off in the period.", filters: ["period", "search"] },
      { key: "slow", title: "Slow-moving stock", heading: "Slow-moving stock", description: "Products in stock that haven't sold for a while.", filters: ["days", "search"] },
    ],
  },
  {
    key: "financial",
    title: "Financial reports",
    description: "Revenue, cost of goods sold and gross profit; money in and out; what customers owe and what is owed to suppliers.",
    permissions: ["reports.financial"],
    views: [
      { key: "profit", title: "Profit", heading: "Profit report", description: "Revenue, cost of goods sold, gross profit and stock losses over time.", filters: ["period", "grouping"] },
      { key: "cash", title: "Money in and out", heading: "Money in and out", description: "Money received and paid by payment method.", filters: ["period"] },
      { key: "balances", title: "Balances", heading: "Balances", description: "Stock at cost, owed by customers and owed to suppliers today, aged, checked against the ledgers.", filters: [] },
    ],
  },
];

export type ReportGroupKey = ReportGroupDef["key"];

export function findReport(group: string, view?: string | null): { group: ReportGroupDef; view: ReportViewDef } | null {
  const g = REPORT_GROUPS.find((x) => x.key === group);
  if (!g) return null;
  const v = g.views.find((x) => x.key === view) ?? g.views[0];
  return { group: g, view: v };
}

export function canSeeView(user: PermissionSubject, group: ReportGroupDef, view: ReportViewDef): boolean {
  return [...group.permissions, ...(view.permissions ?? [])].every((p) => user.permissions.has(p));
}

/** The views of a group this user may open (none: the group is hidden). */
export function visibleViews(user: PermissionSubject, group: ReportGroupDef): ReportViewDef[] {
  return group.views.filter((v) => canSeeView(user, group, v));
}

export const SLOW_MOVING_DAYS = [30, 60, 90, 180, 365] as const;
export const STOCK_LOCATION_FILTERS = [
  { value: "main", label: "Shop floor" },
  { value: "damaged", label: "Damaged stock" },
  { value: "all", label: "All locations" },
] as const;
export type StockLocationFilter = (typeof STOCK_LOCATION_FILTERS)[number]["value"];
