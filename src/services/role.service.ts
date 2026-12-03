import "server-only";
import { prisma } from "@/lib/prisma";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError, NotFoundError } from "@/lib/errors";
import {
  ALL_PERMISSION_KEYS,
  OWNER_ROLE_KEY,
  isPermissionKey,
  requirePermission,
  resolvePermissions,
  type PermissionSubject,
} from "@/lib/permissions";
import { recordAudit } from "./audit.service";

export async function listRoles(user: PermissionSubject) {
  requirePermission(user, "users.view");
  const roles = await prisma.role.findMany({
    orderBy: [{ isSystem: "desc" }, { name: "asc" }],
    include: {
      permissions: { include: { permission: { select: { key: true } } } },
      _count: { select: { users: { where: { isActive: true } } } },
    },
  });
  return roles.map((r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    isSystem: r.isSystem,
    activeUsers: r._count.users,
    permissions: [...resolvePermissions(r.key, r.permissions.map((p) => p.permission.key))],
  }));
}

/**
 * Replace a role's permission set. The owner role is fixed (always everything). A user cannot
 * edit the role they hold, so nobody can grant themselves new rights.
 */
export async function setRolePermissions(ctx: ServiceContext, roleId: string, keys: string[]) {
  requirePermission(ctx.user, "roles.manage");
  const unknown = keys.filter((k) => !isPermissionKey(k));
  if (unknown.length) throw new BusinessRuleError("UNKNOWN_PERMISSION", `Unknown permissions: ${unknown.join(", ")}`);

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

  const wanted = new Set(keys);
  const current = new Set(role.permissions.map((p) => p.permission.key));
  const added = [...wanted].filter((k) => !current.has(k));
  const removed = [...current].filter((k) => !wanted.has(k));
  if (!added.length && !removed.length) return { added, removed };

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
      changes: { role: role.key, added, removed },
    });
  });
  return { added, removed };
}
