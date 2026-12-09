import { ForbiddenError } from "@/lib/errors";
import { ALL_PERMISSION_KEYS, type PermissionKey } from "./keys";
import { OWNER_ROLE_KEY } from "./roles";

export {
  PERMISSIONS,
  ALL_PERMISSION_KEYS,
  PERMISSION_REQUIRES,
  isPermissionKey,
  requirementsOf,
  dependentsOf,
  missingRequirements,
  type PermissionKey,
} from "./keys";
export { SYSTEM_ROLES, OWNER_ROLE_KEY, type SystemRoleKey } from "./roles";

/** The minimum a permission check needs to know about a user. */
export type PermissionSubject = {
  roleKey: string;
  permissions: ReadonlySet<PermissionKey>;
};

/**
 * Resolve a role's effective permissions. The owner role always has every permission,
 * even if rows are missing from role_permission, so the owner can never be locked out.
 */
export function resolvePermissions(roleKey: string, grantedKeys: Iterable<string>): Set<PermissionKey> {
  if (roleKey === OWNER_ROLE_KEY) return new Set(ALL_PERMISSION_KEYS);
  const known = new Set<string>(ALL_PERMISSION_KEYS);
  const result = new Set<PermissionKey>();
  for (const key of grantedKeys) if (known.has(key)) result.add(key as PermissionKey);
  return result;
}

export function can(user: PermissionSubject | null | undefined, permission: PermissionKey): boolean {
  return !!user && user.permissions.has(permission);
}

export function canAny(user: PermissionSubject | null | undefined, permissions: readonly PermissionKey[]): boolean {
  return !!user && permissions.some((p) => user.permissions.has(p));
}

/** Throws ForbiddenError (HTTP 403) when the user lacks the permission. Use it in services. */
export function requirePermission(user: PermissionSubject, permission: PermissionKey): void {
  if (!user.permissions.has(permission)) {
    throw new ForbiddenError(undefined, { permission });
  }
}
