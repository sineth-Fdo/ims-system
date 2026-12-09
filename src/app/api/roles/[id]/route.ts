import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { roleDetailsSchema } from "@/lib/validations/users";
import { deleteRole, updateRole } from "@/services/role.service";

/** PATCH /api/roles/{id} { name, description? }: rename a custom role. */
export const PATCH = withApi<{ id: string }>({ permission: "roles.manage" }, async ({ req, ctx, params }) =>
  updateRole(ctx, uuid.parse(params.id), await parseBody(req, roleDetailsSchema)),
);

/** DELETE /api/roles/{id}: delete a custom role that nobody holds. */
export const DELETE = withApi<{ id: string }>({ permission: "roles.manage" }, async ({ ctx, params }) => deleteRole(ctx, uuid.parse(params.id)));
