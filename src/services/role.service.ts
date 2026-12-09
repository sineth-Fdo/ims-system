import "server-only";
import { prisma, type Db, type TxClient } from "@/lib/prisma";
import type { ServiceContext } from "@/lib/context";
import { normalizeName } from "@/lib/catalog/normalize";
import { BusinessRuleError, ForbiddenError, NotFoundError, fieldConflict } from "@/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import {
  ALL_PERMISSION_KEYS,
  OWNER_ROLE_KEY,
  PERMISSIONS,
  isPermissionKey,
  missingRequirements,
  requirePermission,
  resolvePermissions,
  type PermissionKey,
  type PermissionSubject,
} from "@/lib/permissions";
import type { CreateRoleInput, RoleDetailsInput } from "@/lib/validations/users";
import { diffChanges, recordAudit } from "./audit.service";

/**
 * Roles and what they may do (USR-01, USR-07 … USR-10).
 *
 * Built-in roles (owner, manager, cashier, stock manager) come from the seed: their permissions
 * can be changed, but they can't be renamed or deleted, and the owner role always has everything.
 * The shop can add its own roles (e.g. "Senior cashier", "Accountant"), give them any set of
 * permissions, rename them, and delete them while nobody holds them.
 *
 * Guard rails against privilege escalation:
 *   * nobody can change the permissions of the role they hold;
 *   * someone who is not an owner can only grant or remove permissions they have themselves,
 *     and can only give users roles whose permissions they have themselves;
 *   * a role must also hold what its permissions need (PERMISSION_REQUIRES), so it can never
 *     have a permission it can't actually use.
 */

/** Plenty for one shop; stops a script from filling the table. */
export const MAX_ROLES = 50;

export async function listRoles(user: PermissionSubject) {
  requirePermission(user, "users.view");
  const [roles, active] = await Promise.all([
    prisma.role.findMany({
      orderBy: [{ isSystem: "desc" }, { name: "asc" }],
      include: {
        permissions: { include: { permission: { select: { key: true } } } },
        _count: { select: { users: true } },
      },
    }),
    prisma.userProfile.groupBy({ by: ["roleId"], where: { isActive: true }, _count: { _all: true } }),
  ]);
  const activeByRole = new Map(active.map((a) => [a.roleId, a._count._all]));
  return roles.map((r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    isSystem: r.isSystem,
    activeUsers: activeByRole.get(r.id) ?? 0,
    totalUsers: r._count.users,
    permissions: [...resolvePermissions(r.key, r.permissions.map((p) => p.permission.key))],
  }));
}
export type RoleRow = Awaited<ReturnType<typeof listRoles>>[number];

/** Known keys only, no duplicates, and every requirement present. */
function validatePermissionSet(keys: string[]): PermissionKey[] {
  const unknown = keys.filter((k) => !isPermissionKey(k));
  if (unknown.length) throw new BusinessRuleError("UNKNOWN_PERMISSION", `Unknown permissions: ${unknown.join(", ")}`);
  const set = [...new Set(keys)] as PermissionKey[];
  const missing = missingRequirements(set);
  if (missing.length) {
    const lines = missing.map(
      (m) => `"${PERMISSIONS[m.permission].description}" also needs ${m.missing.map((k) => `"${PERMISSIONS[k].description}"`).join(" and ")}`,
    );
    throw new BusinessRuleError("MISSING_REQUIRED_PERMISSIONS", `Some permissions need others to work: ${lines.join("; ")}.`, {
      missing: missing.map((m) => ({ permission: m.permission, requires: m.missing })),
    });
  }
  return set;
}

/** Non-owners may only hand out (or take away) permissions they hold themselves. */
function assertWithinActorRights(ctx: ServiceContext, changed: PermissionKey[]) {
  if (ctx.user.roleKey === OWNER_ROLE_KEY) return;
  const outside = changed.filter((k) => !ctx.user.permissions.has(k));
  if (outside.length) {
    throw new ForbiddenError("You can only grant or remove permissions that you have yourself.", { permissions: outside });
  }
}

async function assertNameFree(db: Db, normalizedName: string, selfId?: string) {
  const clash = await db.role.findUnique({ where: { normalizedName }, select: { id: true, name: true } });
  if (clash && clash.id !== selfId) throw fieldConflict("name", `The role "${clash.name}" already exists.`);
}

/** custom_<name>, with _2, _3 … if taken. The key never changes, even when the role is renamed. */
async function uniqueRoleKey(tx: TxClient, name: string): Promise<string> {
  const slug =
    normalizeName(name)
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "role";
  const base = `custom_${slug}`;
  const taken = new Set((await tx.role.findMany({ where: { key: { startsWith: base } }, select: { key: true } })).map((r) => r.key));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
}

async function permissionIds(tx: TxClient, keys: PermissionKey[]) {
  const rows = await tx.permission.findMany({ where: { key: { in: keys } }, select: { id: true } });
  if (rows.length !== keys.length) {
    // The code knows a permission the database doesn't: the seed hasn't run since an upgrade.
    throw new BusinessRuleError(
      "PERMISSIONS_NOT_SYNCED",
      "Some permissions are not set up in the database yet. Run the seed (npm run db:seed) and try again.",
    );
  }
  return rows.map((r) => r.id);
}

export async function createRole(ctx: ServiceContext, input: CreateRoleInput) {
  requirePermission(ctx.user, "roles.manage");
  await consumeRateLimit(`user-admin:${ctx.user.id}`, RATE_LIMITS.userAdmin);
  const permissions = validatePermissionSet(input.permissions);
  assertWithinActorRights(ctx, permissions);
  const normalizedName = normalizeName(input.name);

  return prisma.$transaction(async (tx) => {
    // One role creation at a time, so the count limit and the key choice stay exact.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('role.create'))`;
    if ((await tx.role.count()) >= MAX_ROLES) {
      throw new BusinessRuleError("TOO_MANY_ROLES", `A shop can have at most ${MAX_ROLES} roles. Delete a role nobody uses first.`);
    }
    await assertNameFree(tx, normalizedName);
    const role = await tx.role.create({
      data: { key: await uniqueRoleKey(tx, input.name), name: input.name, normalizedName, description: input.description, isSystem: false },
    });
    if (permissions.length) {
      const ids = await permissionIds(tx, permissions);
      await tx.rolePermission.createMany({ data: ids.map((permissionId) => ({ roleId: role.id, permissionId })) });
    }
    await recordAudit(tx, ctx, {
      action: "role.created",
      entityType: "Role",
      entityId: role.id,
      changes: { name: role.name, description: role.description, permissions },
    });
    return { id: role.id, key: role.key, name: role.name, description: role.description, permissions };
  });
}

/** Rename or re-describe a custom role. Built-in roles keep their names (docs and defaults refer to them). */
export async function updateRole(ctx: ServiceContext, id: string, input: RoleDetailsInput) {
  requirePermission(ctx.user, "roles.manage");
  await consumeRateLimit(`user-admin:${ctx.user.id}`, RATE_LIMITS.userAdmin);
  const normalizedName = normalizeName(input.name);

  return prisma.$transaction(async (tx) => {
    const before = await tx.role.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Role");
    if (before.isSystem) throw new BusinessRuleError("SYSTEM_ROLE", "Built-in roles can't be renamed. Create a new role instead.");
    await assertNameFree(tx, normalizedName, id);
    const role = await tx.role.update({ where: { id }, data: { name: input.name, normalizedName, description: input.description } });
    const changes = diffChanges({ name: before.name, description: before.description }, { name: role.name, description: role.description });
    if (Object.keys(changes).length) {
      await recordAudit(tx, ctx, { action: "role.updated", entityType: "Role", entityId: id, changes });
    }
    return { id: role.id, key: role.key, name: role.name, description: role.description };
  });
}

/** Delete a custom role nobody holds (active or not: deactivated users keep their role for history). */
export async function deleteRole(ctx: ServiceContext, id: string) {
  requirePermission(ctx.user, "roles.manage");
  await consumeRateLimit(`user-admin:${ctx.user.id}`, RATE_LIMITS.userAdmin);

  await prisma.$transaction(async (tx) => {
    const role = await tx.role.findUnique({
      where: { id },
      include: { permissions: { include: { permission: { select: { key: true } } } } },
    });
    if (!role) throw new NotFoundError("Role");
    if (role.isSystem) throw new BusinessRuleError("SYSTEM_ROLE", "Built-in roles can't be deleted.");
    const [active, total] = await Promise.all([
      tx.userProfile.count({ where: { roleId: id, isActive: true } }),
      tx.userProfile.count({ where: { roleId: id } }),
    ]);
    if (total > 0) {
      const inactive = total - active;
      throw new BusinessRuleError(
        "ROLE_IN_USE",
        `${total} user${total === 1 ? " has" : "s have"} this role${inactive ? ` (${inactive} deactivated)` : ""}. Give ${total === 1 ? "them" : "each of them"} another role first.`,
        { activeUsers: active, totalUsers: total },
      );
    }
    // If someone is given this role at the same moment, the foreign key stops the delete (409).
    await tx.role.delete({ where: { id } });
    await recordAudit(tx, ctx, {
      action: "role.deleted",
      entityType: "Role",
      entityId: id,
      changes: { name: role.name, key: role.key, permissions: role.permissions.map((p) => p.permission.key) },
    });
  });
  return { deleted: true };
}

/**
 * Replace a role's permission set. The owner role is fixed (always everything). A user cannot
 * edit the role they hold, so nobody can grant themselves new rights.
 */
export async function setRolePermissions(ctx: ServiceContext, roleId: string, keys: string[]) {
  requirePermission(ctx.user, "roles.manage");
  await consumeRateLimit(`user-admin:${ctx.user.id}`, RATE_LIMITS.userAdmin);
  const wantedKeys = validatePermissionSet(keys);

  const role = await prisma.role.findUnique({
    where: { id: roleId },
    include: { permissions: { include: { permission: true } } },
  });
  if (!role) throw new NotFoundError("Role");
  if (role.key === OWNER_ROLE_KEY) {
    throw new BusinessRuleError("OWNER_ROLE_FIXED", "The owner role always has every permission and cannot be edited.");
  }
  if (role.id === ctx.user.roleId) {
    throw new BusinessRuleError("OWN_ROLE", "You cannot change the permissions of your own role.");
  }

  const wanted = new Set<string>(wantedKeys);
  const current = new Set(role.permissions.map((p) => p.permission.key));
  const added = [...wanted].filter((k) => !current.has(k));
  const removed = [...current].filter((k) => !wanted.has(k));
  if (!added.length && !removed.length) return { added, removed };
  assertWithinActorRights(ctx, [...added, ...removed].filter(isPermissionKey));

  await prisma.$transaction(async (tx) => {
    const permissionRows = await tx.permission.findMany({ where: { key: { in: ALL_PERMISSION_KEYS } } });
    const idByKey = new Map(permissionRows.map((p) => [p.key, p.id]));
    await tx.rolePermission.deleteMany({ where: { roleId } });
    const data = [...wanted]
      .map((k) => idByKey.get(k))
      .filter((id): id is string => !!id)
      .map((permissionId) => ({ roleId, permissionId }));
    if (data.length) await tx.rolePermission.createMany({ data });
    await recordAudit(tx, ctx, {
      action: "role.permissions_changed",
      entityType: "Role",
      entityId: roleId,
      changes: { role: role.key, name: role.name, added, removed },
    });
  });
  return { added, removed };
}

/**
 * Who may give a role to a user, or change the account of someone holding it (used by the user
 * service): owners always; anyone else only when they hold every permission of that role.
 * Otherwise "users.manage" alone would let someone hand out rights they were never given.
 */
export async function assertCanAssignRole(ctx: ServiceContext, roleId: string, db: Db = prisma) {
  if (ctx.user.roleKey === OWNER_ROLE_KEY) return;
  const role = await db.role.findUnique({
    where: { id: roleId },
    include: { permissions: { include: { permission: { select: { key: true } } } } },
  });
  if (!role) return;
  const granted = resolvePermissions(role.key, role.permissions.map((p) => p.permission.key));
  const outside = [...granted].filter((k) => !ctx.user.permissions.has(k));
  if (outside.length) {
    throw new ForbiddenError(`Only an owner can do this for the "${role.name}" role: it has permissions you don't have.`, { permissions: outside });
  }
}
