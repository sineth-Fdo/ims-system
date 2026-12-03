import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { rolePermissionsSchema } from "@/lib/validations/users";
import { setRolePermissions } from "@/services/role.service";

export const PUT = withApi<{ id: string }>({ permission: "roles.manage" }, async ({ req, ctx, params }) => {
  const { permissions } = await parseBody(req, rolePermissionsSchema);
  return setRolePermissions(ctx, uuid.parse(params.id), permissions);
});
