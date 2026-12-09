import type { Metadata } from "next";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { RoleManager, type RoleView } from "@/components/users/role-manager";
import { requirePageUser } from "@/lib/auth/session";
import { can, OWNER_ROLE_KEY } from "@/lib/permissions";
import { listRoles } from "@/services/role.service";

export const metadata: Metadata = { title: "Roles & permissions" };

export default async function RolesPage({ searchParams }: PageProps<"/users/roles">) {
  const user = await requirePageUser();
  if (!can(user, "users.view")) return <AccessDenied />;

  const { role } = await searchParams;
  const canManage = can(user, "roles.manage");
  const roles: RoleView[] = (await listRoles(user)).map((r) => ({
    ...r,
    lockedReason:
      r.key === OWNER_ROLE_KEY
        ? "The owner role always has every permission."
        : r.id === user.roleId
          ? "This is your own role: someone else has to change its permissions."
          : !canManage
            ? "You can view roles but not change them (needs “Change which permissions each role has”)."
            : undefined,
  }));

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="Create roles for the jobs in your shop and choose what each one may do. Changes apply on each user's next page load and are enforced on the server."
      />
      <RoleManager
        roles={roles}
        initialRoleId={typeof role === "string" ? role : undefined}
        canManage={canManage}
        actorPermissions={[...user.permissions]}
        actorIsOwner={user.roleKey === OWNER_ROLE_KEY}
      />
    </>
  );
}
