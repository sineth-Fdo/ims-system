import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { loadAuthUser } from "@/lib/auth/session";
import { BusinessRuleError, ConflictError, ForbiddenError } from "@/lib/errors";
import { createUser, setUserActive, setUserPassword, updateUser } from "@/services/user.service";
import { contextFor, deactivateAllOwners, FakeAuthAdmin, insertUser, newContext, roleId, uniq } from "./helpers";

let auth: FakeAuthAdmin;
beforeEach(() => {
  auth = new FakeAuthAdmin();
});

const newUserInput = async (roleKey = "cashier") => ({
  fullName: "New Staff",
  email: `staff-${uniq()}@test.local`,
  phone: null,
  roleId: await roleId(roleKey),
  password: "secret123",
});

describe("creating users", () => {
  it("creates the login, the profile and an audit entry", async () => {
    const owner = await newContext("owner");
    const input = await newUserInput();
    const user = await createUser(owner, input, auth);

    expect(auth.ops()).toEqual(["createUser"]);
    expect(user.email).toBe(input.email);
    expect(user.role.key).toBe("cashier");
    const audit = await prisma.auditLog.findFirst({ where: { action: "user.created", entityId: user.id } });
    expect(audit?.userId).toBe(owner.user.id);
  });

  it("rejects a duplicate email before touching Supabase", async () => {
    const owner = await newContext("owner");
    const input = await newUserInput();
    await createUser(owner, input, auth);
    await expect(createUser(owner, { ...input }, auth)).rejects.toBeInstanceOf(ConflictError);
    expect(auth.ops()).toEqual(["createUser"]);
  });

  it("removes the Supabase login again if saving the profile fails (no orphan accounts)", async () => {
    const owner = await newContext("owner");
    auth.nextId = owner.user.id; // force a primary-key clash on the profile insert
    await expect(createUser(owner, await newUserInput(), auth)).rejects.toThrow();
    expect(auth.ops()).toEqual(["createUser", "deleteUser"]);
  });

  it("a cashier cannot create users (server-side permission check)", async () => {
    const cashier = await newContext("cashier");
    await expect(createUser(cashier, await newUserInput(), auth)).rejects.toBeInstanceOf(ForbiddenError);
    expect(auth.calls).toEqual([]);
  });

  it("a non-owner granted users.manage still cannot create an owner (no privilege escalation)", async () => {
    const managerRole = await roleId("manager");
    const usersManage = await prisma.permission.findUniqueOrThrow({ where: { key: "users.manage" } });
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: managerRole, permissionId: usersManage.id } },
      create: { roleId: managerRole, permissionId: usersManage.id },
      update: {},
    });
    try {
      const manager = await newContext("manager");
      await expect(createUser(manager, await newUserInput("owner"), auth)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(createUser(manager, await newUserInput("cashier"), auth)).resolves.toBeTruthy();
    } finally {
      await prisma.rolePermission.delete({ where: { roleId_permissionId: { roleId: managerRole, permissionId: usersManage.id } } });
    }
  });
});

describe("last-owner protection and deactivation (USR-01, USR-02)", () => {
  it("the only active owner cannot be deactivated or demoted", async () => {
    await deactivateAllOwners();
    const ownerId = await insertUser("owner");
    const owner = await contextFor(ownerId);
    const otherOwnerCtx = { ...owner, user: { ...owner.user, id: "00000000-0000-4000-8000-000000000000" } };

    await expect(setUserActive(otherOwnerCtx, ownerId, false, auth)).rejects.toMatchObject({ code: "LAST_OWNER" });
    const profile = await prisma.userProfile.findUniqueOrThrow({ where: { id: ownerId } });
    await expect(
      updateUser(otherOwnerCtx, ownerId, { fullName: profile.fullName, email: profile.email, phone: null, roleId: await roleId("manager") }, auth),
    ).rejects.toMatchObject({ code: "LAST_OWNER" });
  });

  it("users cannot deactivate themselves or change their own role", async () => {
    const owner = await newContext("owner");
    await expect(setUserActive(owner, owner.user.id, false, auth)).rejects.toMatchObject({ code: "SELF_DEACTIVATE" });
    await expect(
      updateUser(owner, owner.user.id, { fullName: "x", email: owner.user.email, phone: null, roleId: await roleId("manager") }, auth),
    ).rejects.toMatchObject({ code: "OWN_ROLE" });
  });

  it("two owners deactivating each other at the same moment cannot leave zero owners", async () => {
    await deactivateAllOwners();
    const a = await contextFor(await insertUser("owner"));
    const b = await contextFor(await insertUser("owner"));

    const results = await Promise.allSettled([
      setUserActive(a, b.user.id, false, auth),
      setUserActive(b, a.user.id, false, auth),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(BusinessRuleError);
    expect(await prisma.userProfile.count({ where: { isActive: true, role: { key: "owner" } } })).toBe(1);
  });

  it("deactivation blocks access immediately and bans the Supabase login", async () => {
    const owner = await newContext("owner");
    const cashierId = await insertUser("cashier");
    expect(await loadAuthUser(cashierId)).not.toBeNull();

    await setUserActive(owner, cashierId, false, auth);
    expect(await loadAuthUser(cashierId)).toBeNull(); // rejected even with a still-valid token
    expect(auth.calls).toContainEqual({ op: "setBanned", args: [cashierId, true] });

    await setUserActive(owner, cashierId, true, auth);
    expect(await loadAuthUser(cashierId)).not.toBeNull();
    expect(auth.calls).toContainEqual({ op: "setBanned", args: [cashierId, false] });
  });

  it("only owners can reset an owner's password", async () => {
    const owner = await newContext("owner");
    await expect(setUserPassword(owner, await insertUser("cashier"), "secret123", auth)).resolves.toBeUndefined();
    const audit = await prisma.auditLog.findFirst({ where: { action: "user.password_set", userId: owner.user.id } });
    expect(audit).not.toBeNull();
    expect(JSON.stringify(audit, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain("secret123");
  });
});
