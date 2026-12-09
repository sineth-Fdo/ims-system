import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { loadAuthUser } from "@/lib/auth/session";
import { ForbiddenError } from "@/lib/errors";
import { SYSTEM_ROLES, type PermissionKey } from "@/lib/permissions";
import { createRole, deleteRole, listRoles, setRolePermissions, updateRole } from "@/services/role.service";
import { createUser, setUserActive, setUserPassword, updateUser } from "@/services/user.service";
import { contextFor, FakeAuthAdmin, insertUser, newContext, roleId, uniq } from "./helpers";

/** Custom roles (USR-07 … USR-10): created, permissioned, renamed and deleted by the shop. */
const roleInput = (name: string, permissions: string[] = [], description: string | null = null) => ({ name, description, permissions });

async function userWithRole(id: string) {
  const role = await prisma.role.findUniqueOrThrow({ where: { id } });
  return contextFor(await insertUser(role.key));
}

describe("creating roles", () => {
  it("creates a custom role from a template, with a stable custom_ key, and audits it", async () => {
    const owner = await newContext("owner");
    const name = `Senior cashier ${uniq()}`;
    const permissions = [...SYSTEM_ROLES.cashier.permissions, "sales.void", "reports.operational"];
    const role = await createRole(owner, roleInput(name, permissions, "Cashier who can also void and see reports"));

    expect(role.key).toMatch(/^custom_senior_cashier_/);
    expect(new Set(role.permissions)).toEqual(new Set(permissions));
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "role.created", entityId: role.id } });
    expect(audit.changes).toMatchObject({ name, permissions: expect.arrayContaining(["sales.void"]) });

    // A user given the role gets exactly its permissions on their next request.
    const user = await userWithRole(role.id);
    expect(user.user.permissions.has("sales.void")).toBe(true);
    expect(user.user.permissions.has("products.view_cost")).toBe(false);

    const listed = (await listRoles(owner.user)).find((r) => r.id === role.id)!;
    expect(listed).toMatchObject({ isSystem: false, activeUsers: 1, totalUsers: 1 });
  });

  it("refuses names that differ only by case or spacing, including built-in names", async () => {
    const owner = await newContext("owner");
    const name = `Accountant ${uniq()}`;
    await createRole(owner, roleInput(name));
    await expect(createRole(owner, roleInput(`  ${name.toUpperCase().replace(" ", "   ")} `))).rejects.toMatchObject({
      status: 409,
      details: { fieldErrors: { name: [expect.stringContaining("already exists")] } },
    });
    await expect(createRole(owner, roleInput("manager"))).rejects.toMatchObject({ status: 409 });
  });

  it("gives a second role with the same slug its own key", async () => {
    const owner = await newContext("owner");
    const tag = uniq();
    const a = await createRole(owner, roleInput(`Helper ${tag}`));
    const b = await createRole(owner, roleInput(`Helper-${tag}!`));
    expect(a.key).toBe(`custom_helper_${tag.replace(/[^a-z0-9]+/g, "_")}`);
    expect(b.key).toBe(`${a.key}_2`);
  });

  it("rejects a permission set whose requirements are missing, and unknown keys", async () => {
    const owner = await newContext("owner");
    await expect(createRole(owner, roleInput(`Voider ${uniq()}`, ["sales.void"]))).rejects.toMatchObject({
      code: "MISSING_REQUIRED_PERMISSIONS",
      details: { missing: [{ permission: "sales.void", requires: ["sales.view"] }] },
    });
    await expect(createRole(owner, roleInput(`Bad ${uniq()}`, ["made.up"]))).rejects.toMatchObject({ code: "UNKNOWN_PERMISSION" });
    await expect(setRolePermissions(owner, await roleId("cashier"), ["sales.create"])).rejects.toMatchObject({ code: "MISSING_REQUIRED_PERMISSIONS" });
  });

  it("needs roles.manage", async () => {
    const manager = await newContext("manager");
    await expect(createRole(manager, roleInput(`Nope ${uniq()}`))).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("renaming and deleting roles", () => {
  it("renames a custom role (key unchanged, audited); built-in roles keep their names", async () => {
    const owner = await newContext("owner");
    const role = await createRole(owner, roleInput(`Driver ${uniq()}`));
    const renamed = await updateRole(owner, role.id, { name: `Delivery driver ${uniq()}`, description: "Takes orders to garages" });
    expect(renamed.key).toBe(role.key);
    expect(await prisma.auditLog.count({ where: { action: "role.updated", entityId: role.id } })).toBe(1);

    await expect(updateRole(owner, await roleId("cashier"), { name: "Till", description: null })).rejects.toMatchObject({ code: "SYSTEM_ROLE" });
    await expect(updateRole(owner, role.id, { name: "Cashier", description: null })).rejects.toMatchObject({ status: 409 });
  });

  it("deletes only unused custom roles; deactivated users still count", async () => {
    const owner = await newContext("owner");
    await expect(deleteRole(owner, await roleId("cashier"))).rejects.toMatchObject({ code: "SYSTEM_ROLE" });

    const role = await createRole(owner, roleInput(`Temp ${uniq()}`, ["products.view"]));
    const holder = await userWithRole(role.id);
    await setUserActive(owner, holder.user.id, false, new FakeAuthAdmin());
    await expect(deleteRole(owner, role.id)).rejects.toMatchObject({ code: "ROLE_IN_USE", details: { activeUsers: 0, totalUsers: 1 } });

    await updateUser(owner, holder.user.id, { fullName: holder.user.fullName, email: holder.user.email, phone: null, roleId: await roleId("cashier") }, new FakeAuthAdmin());
    await expect(deleteRole(owner, role.id)).resolves.toEqual({ deleted: true });
    expect(await prisma.role.findUnique({ where: { id: role.id } })).toBeNull();
    expect(await prisma.rolePermission.count({ where: { roleId: role.id } })).toBe(0);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "role.deleted", entityId: role.id } });
    expect(audit.changes).toMatchObject({ key: role.key, permissions: ["products.view"] });
  });
});

describe("no privilege escalation through roles", () => {
  /** A non-owner administrator: may manage roles and users, but has no financial or settings rights. */
  async function staffAdmin() {
    const owner = await newContext("owner");
    const permissions: PermissionKey[] = ["users.view", "users.manage", "roles.manage", ...SYSTEM_ROLES.cashier.permissions];
    const role = await createRole(owner, roleInput(`Staff admin ${uniq()}`, permissions));
    return { owner, admin: await userWithRole(role.id), adminRoleId: role.id };
  }

  it("a non-owner can only grant or remove permissions they have themselves", async () => {
    const { owner, admin } = await staffAdmin();
    await expect(createRole(admin, roleInput(`Finance ${uniq()}`, ["reports.financial"]))).rejects.toMatchObject({
      status: 403,
      details: { permissions: ["reports.financial"] },
    });
    const within = await createRole(admin, roleInput(`Counter ${uniq()}`, ["products.view", "sales.view"]));
    expect(within.permissions).toHaveLength(2);

    // Can't add, and can't take away, what they don't hold themselves.
    await expect(setRolePermissions(admin, within.id, ["products.view", "sales.view", "audit.view"])).rejects.toMatchObject({ status: 403 });
    const managerRole = await roleId("manager");
    await expect(setRolePermissions(admin, managerRole, [...SYSTEM_ROLES.manager.permissions].filter((p) => p !== "reports.financial"))).rejects.toMatchObject({
      status: 403,
    });
    // The owner can do both.
    await setRolePermissions(owner, within.id, ["products.view", "sales.view", "reports.financial"]);
  });

  it("nobody edits their own role's permissions", async () => {
    const { admin, adminRoleId } = await staffAdmin();
    await expect(setRolePermissions(admin, adminRoleId, ["users.view"])).rejects.toMatchObject({ code: "OWN_ROLE" });
  });

  it("a non-owner can't give out, or take over accounts with, a role that has more rights than they do", async () => {
    const { admin } = await staffAdmin();
    const auth = new FakeAuthAdmin();
    const input = (roleKeyId: string) => ({ fullName: "New Person", email: `p-${uniq()}@test.local`, phone: null, roleId: roleKeyId, password: "secret123" });

    await expect(createUser(admin, input(await roleId("manager")), auth)).rejects.toBeInstanceOf(ForbiddenError);
    const cashier = await createUser(admin, input(await roleId("cashier")), auth);
    expect(cashier.role.key).toBe("cashier");

    const managerId = await insertUser("manager");
    await expect(setUserPassword(admin, managerId, "takeover123", auth)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setUserActive(admin, managerId, false, auth)).rejects.toBeInstanceOf(ForbiddenError);
    const manager = (await loadAuthUser(managerId))!;
    await expect(
      updateUser(admin, managerId, { fullName: manager.fullName, email: manager.email, phone: null, roleId: await roleId("cashier") }, auth),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      updateUser(admin, cashier.id, { fullName: cashier.fullName, email: cashier.email, phone: null, roleId: await roleId("manager") }, auth),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
