import { describe, expect, it } from "vitest";
import { ForbiddenError } from "@/lib/errors";
import {
  ALL_PERMISSION_KEYS,
  can,
  canAny,
  isPermissionKey,
  requirePermission,
  resolvePermissions,
  SYSTEM_ROLES,
  PERMISSION_REQUIRES,
  dependentsOf,
  missingRequirements,
  requirementsOf,
  type PermissionKey,
} from "@/lib/permissions";

const subject = (roleKey: string, keys: string[]) => ({ roleKey, permissions: resolvePermissions(roleKey, keys) });

describe("permission resolution", () => {
  it("gives the owner every permission even with no rows (owner can never be locked out)", () => {
    const owner = subject("owner", []);
    expect(owner.permissions.size).toBe(ALL_PERMISSION_KEYS.length);
    for (const key of ALL_PERMISSION_KEYS) expect(can(owner, key)).toBe(true);
  });

  it("ignores unknown permission keys stored in the database", () => {
    const s = subject("cashier", ["sales.create", "does.not.exist"]);
    expect([...s.permissions]).toEqual(["sales.create"]);
  });

  it("requirePermission throws a 403 ForbiddenError naming the permission", () => {
    const s = subject("cashier", ["sales.create"]);
    expect(() => requirePermission(s, "sales.create")).not.toThrow();
    try {
      requirePermission(s, "users.manage");
      expect.fail("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(ForbiddenError);
      expect((e as ForbiddenError).status).toBe(403);
      expect((e as ForbiddenError).details).toEqual({ permission: "users.manage" });
    }
  });

  it("can/canAny are false for a missing user", () => {
    expect(can(null, "sales.create")).toBe(false);
    expect(canAny(undefined, ["sales.create"])).toBe(false);
  });
});

describe("default role permissions (BUSINESS_RULES default matrix)", () => {
  const role = (key: keyof typeof SYSTEM_ROLES) => subject(key, [...SYSTEM_ROLES[key].permissions]);

  it("only references permissions that exist", () => {
    for (const def of Object.values(SYSTEM_ROLES)) {
      for (const key of def.permissions) expect(isPermissionKey(key), key).toBe(true);
    }
  });

  it("cashier can sell and take payments but cannot see costs, manage users or adjust stock", () => {
    const c = role("cashier");
    expect(can(c, "sales.create")).toBe(true);
    expect(can(c, "customer_payments.manage")).toBe(true);
    expect(can(c, "returns.sales")).toBe(true);
    for (const denied of ["users.manage", "settings.manage", "reports.financial", "products.view_cost", "inventory.adjust", "sales.void", "sales.discount_override", "credit.override"] as const) {
      expect(can(c, denied), denied).toBe(false);
    }
  });

  it("manager runs operations but cannot manage users, roles, settings or read the audit log", () => {
    const m = role("manager");
    expect(can(m, "purchases.manage")).toBe(true);
    expect(can(m, "reports.financial")).toBe(true);
    expect(can(m, "sales.void")).toBe(true);
    for (const denied of ["users.manage", "roles.manage", "settings.manage", "audit.view"] as const) {
      expect(can(m, denied), denied).toBe(false);
    }
  });

  it("stock manager handles stock and purchases but cannot sell or see financial reports", () => {
    const s = role("stock_manager");
    expect(can(s, "inventory.adjust")).toBe(true);
    expect(can(s, "purchases.manage")).toBe(true);
    for (const denied of ["sales.create", "reports.financial", "customers.manage", "supplier_payments.manage"] as const) {
      expect(can(s, denied), denied).toBe(false);
    }
  });
});

describe("permission requirements (custom roles)", () => {
  it("only names real permissions, and has no cycles", () => {
    for (const [key, needs] of Object.entries(PERMISSION_REQUIRES)) {
      expect(isPermissionKey(key)).toBe(true);
      for (const n of needs ?? []) expect(isPermissionKey(n)).toBe(true);
      expect(requirementsOf(key as PermissionKey)).not.toContain(key);
    }
  });

  it("the built-in roles already satisfy every requirement", () => {
    for (const [key, role] of Object.entries(SYSTEM_ROLES)) {
      expect(missingRequirements(role.permissions), key).toEqual([]);
    }
  });

  it("follows requirements through other permissions, both ways", () => {
    expect(requirementsOf("sales.discount_override").sort()).toEqual(["products.view", "sales.create", "sales.view"]);
    expect(requirementsOf("customer_payments.void").sort()).toEqual(["customer_payments.manage", "customers.view"]);
    expect(dependentsOf("sales.view")).toEqual(expect.arrayContaining(["sales.create", "sales.void", "returns.sales", "sales.discount_override", "credit.override"]));
    expect(dependentsOf("reports.financial")).toEqual([]);
  });

  it("lists what is missing per permission", () => {
    expect(missingRequirements(["sales.void"])).toEqual([{ permission: "sales.void", missing: ["sales.view"] }]);
    expect(missingRequirements(["sales.void", "sales.view"])).toEqual([]);
    expect(missingRequirements([])).toEqual([]);
  });
});
