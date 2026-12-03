import { ALL_PERMISSION_KEYS, type PermissionKey } from "./keys";

/**
 * Built-in roles and their default permissions (docs/BUSINESS_RULES.md, "Default role permissions").
 * The seed creates these and applies the defaults only when a role is first created. After that,
 * the owner can change them in Users → Roles, and the seed does not overwrite those changes.
 */
export const OWNER_ROLE_KEY = "owner";

export type SystemRoleKey = "owner" | "manager" | "cashier" | "stock_manager";

export const SYSTEM_ROLES: Record<SystemRoleKey, { name: string; description: string; permissions: readonly PermissionKey[] }> = {
  owner: {
    name: "Owner / Admin",
    description: "Full access to everything, including users, settings and financial reports.",
    permissions: ALL_PERMISSION_KEYS,
  },
  manager: {
    name: "Manager",
    description: "Runs daily operations: catalog, purchasing, sales, inventory and reports.",
    permissions: [
      "users.view",
      "settings.view",
      "products.view",
      "products.manage",
      "products.view_cost",
      "suppliers.view",
      "suppliers.manage",
      "customers.view",
      "customers.manage",
      "inventory.view",
      "inventory.adjust",
      "purchases.view",
      "purchases.manage",
      "supplier_payments.manage",
      "returns.purchases",
      "sales.view",
      "sales.create",
      "sales.discount_override",
      "sales.void",
      "returns.sales",
      "customer_payments.manage",
      "customer_payments.void",
      "credit.override",
      "credit.adjust",
      "reports.operational",
      "reports.financial",
    ],
  },
  cashier: {
    name: "Cashier",
    description: "Counter sales, customers and customer payments.",
    permissions: [
      "products.view",
      "customers.view",
      "customers.manage",
      "inventory.view",
      "sales.view",
      "sales.create",
      "returns.sales",
      "customer_payments.manage",
    ],
  },
  stock_manager: {
    name: "Stock Manager",
    description: "Catalog, receiving purchases, stock adjustments and stock history.",
    permissions: [
      "products.view",
      "products.manage",
      "suppliers.view",
      "inventory.view",
      "inventory.adjust",
      "purchases.view",
      "purchases.manage",
      "returns.purchases",
      "reports.operational",
    ],
  },
};
