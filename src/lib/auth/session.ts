import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { prisma, type Db } from "@/lib/prisma";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { UnauthorizedError } from "@/lib/errors";
import { resolvePermissions, type PermissionKey } from "@/lib/permissions";

/**
 * Data Access Layer for authentication. Everything that needs "who is the current user?"
 * goes through here, so the rules live in one place:
 *   1. the Supabase JWT is *verified* (getClaims checks the signature), not just decoded
 *   2. the user must have an application profile
 *   3. the profile must be active, so deactivated staff are rejected even with a valid token
 *   4. permissions are loaded fresh from the database on each request
 */
export type AuthUser = {
  id: string;
  email: string;
  fullName: string;
  roleId: string;
  roleKey: string;
  roleName: string;
  permissions: ReadonlySet<PermissionKey>;
};

/** Plain, serializable version for Client Components (Sets can't cross the server/client boundary). */
export type ClientUser = Omit<AuthUser, "permissions"> & { permissions: PermissionKey[] };

export function toClientUser(user: AuthUser): ClientUser {
  return { ...user, permissions: [...user.permissions] };
}

/** Load the application user for a verified auth id. Returns null if missing or inactive. */
export async function loadAuthUser(userId: string, db: Db = prisma): Promise<AuthUser | null> {
  const profile = await db.userProfile.findUnique({
    where: { id: userId },
    include: { role: { include: { permissions: { include: { permission: { select: { key: true } } } } } } },
  });
  if (!profile || !profile.isActive) return null;

  return {
    id: profile.id,
    email: profile.email,
    fullName: profile.fullName,
    roleId: profile.roleId,
    roleKey: profile.role.key,
    roleName: profile.role.name,
    permissions: resolvePermissions(
      profile.role.key,
      profile.role.permissions.map((rp) => rp.permission.key),
    ),
  };
}

/**
 * The current user for this request, or null. Memoized per request with React cache(),
 * so layouts, pages and components can all call it without repeating the work.
 * Reads cookies, so with Cache Components callers must render inside <Suspense>.
 */
export const getCurrentUser = cache(async (): Promise<AuthUser | null> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (error || !userId) return null;
  return loadAuthUser(userId);
});

/** For Route Handlers and services: throws 401 when there is no valid, active user. */
export async function requireUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) throw new UnauthorizedError();
  return user;
}

/** For pages: redirects to /login when there is no valid, active user. */
export async function requirePageUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}
