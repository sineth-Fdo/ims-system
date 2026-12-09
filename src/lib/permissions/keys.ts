/**
 * Every permission in the system. This file is the single source of truth: the seed syncs it
 * into the `permission` table, and code refers to keys by these literals (type-checked).
 * Adding a key requires re-running the seed (`npm run db:seed`).
 */
export const PERMISSIONS = {
  // Users & access
  "users.view": { module: "Users", description: "View user accounts" },
  "users.manage": { module: "Users", description: "Create users, change roles, activate/deactivate, set passwords" },
  "roles.manage": { module: "Users", description: "Change which permissions each role has" },

  // Settings & audit
  "settings.view": { module: "Settings", description: "View system settings" },
  "settings.manage": { module: "Settings", description: "Change shop details, numbering, payment methods and rules" },
  "audit.view": { module: "Audit", description: "View the audit log" },

  // Catalog
  "products.view": { module: "Products", description: "View products, categories, brands and vehicles" },
  "products.manage": { module: "Products", description: "Create and edit products, categories, brands and vehicle compatibility" },
  "products.view_cost": { module: "Products", description: "See purchase prices and average costs" },

  // Parties
  "suppliers.view": { module: "Suppliers", description: "View suppliers" },
  "suppliers.manage": { module: "Suppliers", description: "Create and edit suppliers" },
  "customers.view": { module: "Customers", description: "View customers and their balances" },
  "customers.manage": { module: "Customers", description: "Create and edit customers" },

  // Inventory
  "inventory.view": { module: "Inventory", description: "View stock levels and stock movement history" },
  "inventory.adjust": { module: "Inventory", description: "Record opening stock, adjustments, damage and write-offs" },

  // Purchases
  "purchases.view": { module: "Purchases", description: "View purchases" },
  "purchases.manage": { module: "Purchases", description: "Create, receive and cancel purchases" },
  "supplier_payments.manage": { module: "Purchases", description: "Record and void supplier payments" },
  "returns.purchases": { module: "Purchases", description: "Return stock to suppliers" },

  // Sales
  "sales.view": { module: "Sales", description: "View sales history and invoices" },
  "sales.create": { module: "Sales", description: "Use the POS to complete sales" },
  "sales.discount_override": { module: "Sales", description: "Give discounts above the configured limit" },
  "sales.void": { module: "Sales", description: "Void completed sales" },
  "returns.sales": { module: "Sales", description: "Process customer returns" },

  // Customer credit
  "customer_payments.manage": { module: "Credit", description: "Record customer payments" },
  "customer_payments.void": { module: "Credit", description: "Void customer payments" },
  "credit.override": { module: "Credit", description: "Sell beyond a customer's credit limit" },
  "credit.adjust": { module: "Credit", description: "Post manual adjustments to customer balances" },

  // Reports
  "reports.operational": { module: "Reports", description: "Sales, purchase and stock reports (no cost or profit figures)" },
  "reports.financial": { module: "Reports", description: "Cost, valuation, gross profit and payables reports" },
} as const satisfies Record<string, { module: string; description: string }>;

export type PermissionKey = keyof typeof PERMISSIONS;

export const ALL_PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, value);
}

/**
 * Permissions that only make sense together with others: you can't void a sale you can't see,
 * or receive a purchase without seeing suppliers and products. A role that has a permission
 * must also have everything it requires (checked on the server when roles are saved; the role
 * editor ticks the requirements for you). The built-in roles satisfy these by construction.
 */
export const PERMISSION_REQUIRES: Partial<Record<PermissionKey, readonly PermissionKey[]>> = {
  "users.manage": ["users.view"],
  "roles.manage": ["users.view"],
  "settings.manage": ["settings.view"],
  "products.manage": ["products.view"],
  "products.view_cost": ["products.view"],
  "suppliers.manage": ["suppliers.view"],
  "customers.manage": ["customers.view"],
  "inventory.adjust": ["inventory.view", "products.view"],
  "purchases.manage": ["purchases.view", "suppliers.view", "products.view"],
  "supplier_payments.manage": ["purchases.view", "suppliers.view"],
  "returns.purchases": ["purchases.view"],
  "sales.create": ["sales.view", "products.view"],
  "sales.discount_override": ["sales.create"],
  "sales.void": ["sales.view"],
  "returns.sales": ["sales.view"],
  "customer_payments.manage": ["customers.view"],
  "customer_payments.void": ["customer_payments.manage"],
  "credit.override": ["sales.create", "customers.view"],
  "credit.adjust": ["customers.view"],
};

/** Everything `key` needs, directly or through other requirements. */
export function requirementsOf(key: PermissionKey): PermissionKey[] {
  const out = new Set<PermissionKey>();
  const visit = (k: PermissionKey) => {
    for (const r of PERMISSION_REQUIRES[k] ?? []) {
      if (!out.has(r)) {
        out.add(r);
        visit(r);
      }
    }
  };
  visit(key);
  return [...out];
}

/** Permissions that need `key` (directly or indirectly): unticking `key` must untick these too. */
export function dependentsOf(key: PermissionKey): PermissionKey[] {
  return ALL_PERMISSION_KEYS.filter((k) => k !== key && requirementsOf(k).includes(key));
}

/** For each permission in the set whose requirements are missing, the missing ones. */
export function missingRequirements(keys: Iterable<string>): { permission: PermissionKey; missing: PermissionKey[] }[] {
  const set = new Set(keys);
  return ALL_PERMISSION_KEYS.filter((k) => set.has(k))
    .map((permission) => ({ permission, missing: requirementsOf(permission).filter((r) => !set.has(r)) }))
    .filter((x) => x.missing.length > 0);
}
