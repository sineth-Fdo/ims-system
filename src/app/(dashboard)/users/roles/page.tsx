import type { Metadata } from "next";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { RolePermissionsEditor, type RoleView } from "@/components/users/role-permissions-editor";
import { requirePageUser } from "@/lib/auth/session";
import { can, OWNER_ROLE_KEY } from "@/lib/permissions";
import { listRoles } from "@/services/role.service";

export const metadata: Metadata = { title: "Roles & permissions" };

export default async function RolesPage() {
  const user = await requirePageUser();
  if (!can(user, "users.view")) return <AccessDenied />;

  const canManage = can(user, "roles.manage");
  const roles: RoleView[] = (await listRoles(user)).map((r) => {
    const lockedReason =
      r.key === OWNER_ROLE_KEY
        ? "The owner role always has every permission."
        : r.id === user.roleId
          ? "You cannot change the permissions of your own role."
          : !canManage
            ? "Only the owner can change permissions."
            : undefined;
    return { ...r, editable: !lockedReason, lockedReason };
  });

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="What each role can do. Changes apply on the user's next page load. Every check is also enforced on the server."
      />
      <RolePermissionsEditor roles={roles} />
    </>
  );
}
