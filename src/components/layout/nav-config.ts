import {
  LayoutDashboardIcon,
  UsersIcon,
  ShieldCheckIcon,
  SettingsIcon,
  ScrollTextIcon,
  PackageIcon,
  FolderTreeIcon,
  TagIcon,
  CarIcon,
  SearchCheckIcon,
  TruckIcon,
  ContactIcon,
  WarehouseIcon,
  ClipboardListIcon,
  HistoryIcon,
  PackagePlusIcon,
  ShoppingCartIcon,
  WalletIcon,
  Undo2Icon,
  HandCoinsIcon,
  MonitorSmartphoneIcon,
  ReceiptIcon,
  RotateCcwIcon,
  BanknoteIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  type LucideIcon,
} from "lucide-react";
import type { PermissionKey } from "@/lib/permissions/keys";

/**
 * Sidebar navigation. Each module adds its entry when it is actually built, so the menu
 * never links to unfinished pages. Items are hidden when the user lacks the permission;
 * the pages and APIs enforce the same permission on the server.
 */
export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
  permission?: PermissionKey;
  /** Shown when the user has at least one of these. */
  anyPermission?: PermissionKey[];
};
export type NavGroup = { label: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [{ title: "Dashboard", href: "/dashboard", icon: LayoutDashboardIcon }],
  },
  {
    label: "Sales",
    items: [
      { title: "Point of sale", href: "/pos", icon: MonitorSmartphoneIcon, permission: "sales.create" },
      { title: "Sales", href: "/sales", icon: ReceiptIcon, permission: "sales.view" },
      { title: "Customer returns", href: "/sales/returns", icon: RotateCcwIcon, permission: "sales.view" },
      { title: "Customer payments", href: "/sales/payments", icon: BanknoteIcon, permission: "customers.view" },
      { title: "Owed by customers", href: "/sales/receivables", icon: CalendarClockIcon, permission: "customers.view" },
    ],
  },
  {
    label: "Reports",
    items: [{ title: "Reports", href: "/reports", icon: ChartColumnIcon, anyPermission: ["reports.operational", "reports.financial"] }],
  },
  {
    label: "Catalog",
    items: [
      { title: "Products", href: "/products", icon: PackageIcon, permission: "products.view" },
      { title: "Find parts by vehicle", href: "/vehicles/find-parts", icon: SearchCheckIcon, permission: "products.view" },
      { title: "Categories", href: "/products/categories", icon: FolderTreeIcon, permission: "products.view" },
      { title: "Brands", href: "/products/brands", icon: TagIcon, permission: "products.view" },
      { title: "Vehicles", href: "/vehicles", icon: CarIcon, permission: "products.view" },
    ],
  },
  {
    label: "Inventory",
    items: [
      { title: "Stock levels", href: "/inventory", icon: WarehouseIcon, permission: "inventory.view" },
      { title: "Adjustments", href: "/inventory/adjustments", icon: ClipboardListIcon, permission: "inventory.view" },
      { title: "Stock movements", href: "/inventory/movements", icon: HistoryIcon, permission: "inventory.view" },
      { title: "Opening stock", href: "/inventory/opening-stock", icon: PackagePlusIcon, permission: "inventory.adjust" },
    ],
  },
  {
    label: "Purchasing",
    items: [
      { title: "Purchases", href: "/purchases", icon: ShoppingCartIcon, permission: "purchases.view" },
      { title: "Supplier payments", href: "/purchases/payments", icon: WalletIcon, permission: "purchases.view" },
      { title: "Returns to suppliers", href: "/purchases/returns", icon: Undo2Icon, permission: "purchases.view" },
      { title: "Owed to suppliers", href: "/purchases/payables", icon: HandCoinsIcon, permission: "purchases.view" },
    ],
  },
  {
    label: "Contacts",
    items: [
      { title: "Customers", href: "/customers", icon: ContactIcon, permission: "customers.view" },
      { title: "Suppliers", href: "/suppliers", icon: TruckIcon, permission: "suppliers.view" },
    ],
  },
  {
    label: "Administration",
    items: [
      { title: "Users", href: "/users", icon: UsersIcon, permission: "users.view" },
      { title: "Roles & permissions", href: "/users/roles", icon: ShieldCheckIcon, permission: "users.view" },
      { title: "Settings", href: "/settings", icon: SettingsIcon, permission: "settings.view" },
      { title: "Audit log", href: "/audit-logs", icon: ScrollTextIcon, permission: "audit.view" },
    ],
  },
];

/** Labels for breadcrumb segments that aren't nav items. */
export const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  users: "Users",
  roles: "Roles & permissions",
  settings: "Settings",
  "audit-logs": "Audit log",
  profile: "My profile",
  products: "Products",
  categories: "Categories",
  brands: "Brands",
  new: "New",
  edit: "Edit",
  vehicles: "Vehicles",
  "find-parts": "Find parts",
  suppliers: "Suppliers",
  customers: "Customers",
  inventory: "Inventory",
  adjustments: "Adjustments",
  movements: "Stock movements",
  "opening-stock": "Opening stock",
  purchases: "Purchases",
  payments: "Supplier payments",
  returns: "Returns",
  return: "Return goods",
  payables: "Owed to suppliers",
  pos: "Point of sale",
  sales: "Sales",
  receivables: "Owed by customers",
  statement: "Statement",
  reports: "Reports",
  stock: "Stock",
  financial: "Financial",
  print: "Print",
};

/** Labels for whole paths, where a segment means different things in different places. */
export const PATH_LABELS: Record<string, string> = {
  "/sales/payments": "Customer payments",
  "/purchases/payments": "Supplier payments",
  "/reports/sales": "Sales reports",
  "/reports/purchases": "Purchase reports",
  "/reports/stock": "Stock reports",
  "/reports/financial": "Financial reports",
};
