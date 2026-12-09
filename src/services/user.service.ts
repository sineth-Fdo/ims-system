import "server-only";
import { prisma, type TxClient } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { OWNER_ROLE_KEY, requirePermission, type PermissionSubject } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { supabaseAuthAdmin, type AuthAdminGateway } from "@/lib/auth/auth-admin";
import type { CreateUserInput, UpdateUserInput, UserListQuery } from "@/lib/validations/users";
import { diffChanges, recordAudit } from "./audit.service";
import { assertCanAssignRole } from "./role.service";

/**
 * User management (owner). Business rules (docs/BUSINESS_RULES.md USR-01, USR-02):
 *   * Only owners can create, modify or assign the owner role (prevents privilege escalation
 *     when users.manage is granted to someone else).
 *   * The last active owner cannot be deactivated or demoted (row-locked check, race-safe).
 *   * Users cannot deactivate themselves.
 *   * Deactivation also bans the Supabase login, and getCurrentUser rejects inactive profiles,
 *     so access ends even if the ban call fails.
 */

const userSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  role: { select: { id: true, key: true, name: true } },
} satisfies Prisma.UserProfileSelect;

export type UserRow = Prisma.UserProfileGetPayload<{ select: typeof userSelect }>;

export async function listUsers(user: PermissionSubject, query: UserListQuery) {
  requirePermission(user, "users.view");
  const where: Prisma.UserProfileWhereInput = {
    ...(query.q
      ? { OR: [{ fullName: { contains: query.q, mode: "insensitive" } }, { email: { contains: query.q, mode: "insensitive" } }] }
      : {}),
    ...(query.roleId ? { roleId: query.roleId } : {}),
    ...(query.status === "active" ? { isActive: true } : query.status === "inactive" ? { isActive: false } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.userProfile.findMany({
      where,
      select: userSelect,
      orderBy: [{ isActive: "desc" }, { fullName: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.userProfile.count({ where }),
  ]);
  return { rows, total, page: query.page, pageSize: query.pageSize };
}

export async function getUser(user: PermissionSubject, id: string): Promise<UserRow> {
  requirePermission(user, "users.view");
  const row = await prisma.userProfile.findUnique({ where: { id }, select: userSelect });
  if (!row) throw new NotFoundError("User");
  return row;
}

function assertOwnerActor(ctx: ServiceContext, reason: string) {
  if (ctx.user.roleKey !== OWNER_ROLE_KEY) throw new ForbiddenError(`Only an owner can ${reason}.`);
}

/** Lock all active owner rows and return their ids. Serializes concurrent owner changes. */
async function lockActiveOwners(tx: TxClient): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT up.id FROM user_profile up
    JOIN role r ON r.id = up.role_id
    WHERE r.key = ${OWNER_ROLE_KEY} AND up.is_active
    FOR UPDATE OF up`;
  return rows.map((r) => r.id);
}

async function assertNotLastOwner(tx: TxClient, targetId: string) {
  const owners = await lockActiveOwners(tx);
  if (owners.includes(targetId) && owners.length <= 1) {
    throw new BusinessRuleError("LAST_OWNER", "This is the only active owner. Make another user an owner first.");
  }
}

async function getRoleOrThrow(tx: TxClient | typeof prisma, roleId: string) {
  const role = await tx.role.findUnique({ where: { id: roleId } });
  if (!role) throw new BusinessRuleError("INVALID_ROLE", "The selected role does not exist.");
  return role;
}

export async function createUser(
  ctx: ServiceContext,
  input: CreateUserInput,
  authAdmin: AuthAdminGateway = supabaseAuthAdmin,
): Promise<UserRow> {
  requirePermission(ctx.user, "users.manage");
  await consumeRateLimit(`user-admin:${ctx.user.id}`, RATE_LIMITS.userAdmin);

  const role = await getRoleOrThrow(prisma, input.roleId);
  if (role.key === OWNER_ROLE_KEY) assertOwnerActor(ctx, "create another owner");
  await assertCanAssignRole(ctx, role.id);
  if (await prisma.userProfile.findUnique({ where: { email: input.email } })) {
    throw new ConflictError("A user with this email already exists.");
  }

  // 1) Login account in Supabase Auth (external, cannot join our DB transaction).
  const { id } = await authAdmin.createUser({ email: input.email, password: input.password, fullName: input.fullName });

  // 2) Application profile + audit in one transaction. On failure, undo step 1.
  try {
    return await prisma.$transaction(async (tx) => {
      const created = await tx.userProfile.create({
        data: {
          id,
          fullName: input.fullName,
          email: input.email,
          phone: input.phone,
          roleId: role.id,
          createdById: ctx.user.id,
        },
        select: userSelect,
      });
      await recordAudit(tx, ctx, {
        action: "user.created",
        entityType: "UserProfile",
        entityId: id,
        changes: { fullName: input.fullName, email: input.email, role: role.key },
      });
      return created;
    });
  } catch (error) {
    await authAdmin.deleteUser(id).catch((cleanupError) =>
      logger.error("users.orphan_auth_user_not_removed", { requestId: ctx.requestId, authUserId: id, error: cleanupError }),
    );
    throw error;
  }
}

export async function updateUser(
  ctx: ServiceContext,
  id: string,
  input: UpdateUserInput,
  authAdmin: AuthAdminGateway = supabaseAuthAdmin,
): Promise<UserRow> {
  requirePermission(ctx.user, "users.manage");
  await consumeRateLimit(`user-admin:${ctx.user.id}`, RATE_LIMITS.userAdmin);

  const before = await prisma.userProfile.findUnique({ where: { id }, include: { role: true } });
  if (!before) throw new NotFoundError("User");
  const newRole = await getRoleOrThrow(prisma, input.roleId);
  const roleChanged = newRole.id !== before.roleId;

  if (before.role.key === OWNER_ROLE_KEY && id !== ctx.user.id) assertOwnerActor(ctx, "edit an owner account");
  if (roleChanged && (newRole.key === OWNER_ROLE_KEY || before.role.key === OWNER_ROLE_KEY)) {
    assertOwnerActor(ctx, "grant or remove the owner role");
  }
  if (roleChanged && id === ctx.user.id) {
    throw new BusinessRuleError("OWN_ROLE", "You cannot change your own role.");
  }
  // Managing someone whose role has more rights than you, or handing out such a role, is for owners.
  if (id !== ctx.user.id) await assertCanAssignRole(ctx, before.roleId);
  if (roleChanged) await assertCanAssignRole(ctx, newRole.id);

  const emailChanged = input.email !== before.email;
  if (emailChanged) {
    if (await prisma.userProfile.findUnique({ where: { email: input.email } })) {
      throw new ConflictError("A user with this email already exists.");
    }
    await authAdmin.updateEmail(id, input.email);
  }

  try {
    return await prisma.$transaction(async (tx) => {
      if (roleChanged && before.role.key === OWNER_ROLE_KEY) await assertNotLastOwner(tx, id);
      const updated = await tx.userProfile.update({
        where: { id },
        data: { fullName: input.fullName, email: input.email, phone: input.phone, roleId: newRole.id },
        select: userSelect,
      });
      await recordAudit(tx, ctx, {
        action: roleChanged ? "user.role_changed" : "user.updated",
        entityType: "UserProfile",
        entityId: id,
        changes: diffChanges(
          { fullName: before.fullName, email: before.email, phone: before.phone, role: before.role.key },
          { fullName: input.fullName, email: input.email, phone: input.phone, role: newRole.key },
        ),
      });
      return updated;
    });
  } catch (error) {
    if (emailChanged) await authAdmin.updateEmail(id, before.email).catch(() => undefined);
    throw error;
  }
}

export async function setUserActive(
  ctx: ServiceContext,
  id: string,
  isActive: boolean,
  authAdmin: AuthAdminGateway = supabaseAuthAdmin,
): Promise<UserRow> {
  requirePermission(ctx.user, "users.manage");
  await consumeRateLimit(`user-admin:${ctx.user.id}`, RATE_LIMITS.userAdmin);
  if (id === ctx.user.id && !isActive) {
    throw new BusinessRuleError("SELF_DEACTIVATE", "You cannot deactivate your own account.");
  }
  const target = await prisma.userProfile.findUnique({ where: { id }, include: { role: true } });
  if (!target) throw new NotFoundError("User");
  if (target.role.key === OWNER_ROLE_KEY) assertOwnerActor(ctx, "activate or deactivate an owner");
  await assertCanAssignRole(ctx, target.roleId);
  if (target.isActive === isActive) return getUser(ctx.user, id);

  // Re-activating: lift the login ban first, so a failure leaves the user consistently inactive.
  if (isActive) await authAdmin.setBanned(id, false);

  const updated = await prisma.$transaction(async (tx) => {
    if (!isActive) await assertNotLastOwner(tx, id);
    const row = await tx.userProfile.update({ where: { id }, data: { isActive }, select: userSelect });
    await recordAudit(tx, ctx, {
      action: isActive ? "user.activated" : "user.deactivated",
      entityType: "UserProfile",
      entityId: id,
    });
    return row;
  });

  if (!isActive) {
    // The DB flag already blocks every request (getCurrentUser checks it). The ban also stops
    // token refresh at Supabase. If it fails, log it: access is still denied.
    await authAdmin.setBanned(id, true).catch((error) =>
      logger.warn("users.auth_ban_failed", { requestId: ctx.requestId, userId: id, note: "the database flag still blocks access", error }),
    );
  }
  return updated;
}

export async function setUserPassword(
  ctx: ServiceContext,
  id: string,
  password: string,
  authAdmin: AuthAdminGateway = supabaseAuthAdmin,
): Promise<void> {
  requirePermission(ctx.user, "users.manage");
  await consumeRateLimit(`user-admin:${ctx.user.id}`, RATE_LIMITS.userAdmin);
  const target = await prisma.userProfile.findUnique({ where: { id }, include: { role: true } });
  if (!target) throw new NotFoundError("User");
  if (target.role.key === OWNER_ROLE_KEY && id !== ctx.user.id) assertOwnerActor(ctx, "reset an owner's password");
  // Setting the password of someone with more rights would be a way to sign in as them.
  if (id !== ctx.user.id) await assertCanAssignRole(ctx, target.roleId);

  await authAdmin.setPassword(id, password);
  await recordAudit(prisma, ctx, { action: "user.password_set", entityType: "UserProfile", entityId: id });
}

export async function updateOwnProfile(ctx: ServiceContext, input: { fullName: string; phone: string | null }) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.userProfile.findUniqueOrThrow({ where: { id: ctx.user.id } });
    const updated = await tx.userProfile.update({
      where: { id: ctx.user.id },
      data: { fullName: input.fullName, phone: input.phone },
      select: userSelect,
    });
    await recordAudit(tx, ctx, {
      action: "user.profile_updated",
      entityType: "UserProfile",
      entityId: ctx.user.id,
      changes: diffChanges({ fullName: before.fullName, phone: before.phone }, input),
    });
    return updated;
  });
}
