import { withApi, parseBody, created } from "@/lib/api/handler";
import { createRoleSchema } from "@/lib/validations/users";
import { createRole, listRoles } from "@/services/role.service";

export const GET = withApi({ permission: "users.view" }, async ({ ctx }) => listRoles(ctx.user));

/** POST /api/roles { name, description?, permissions[] } → a new custom role. */
export const POST = withApi({ permission: "roles.manage" }, async ({ req, ctx }) => created(await createRole(ctx, await parseBody(req, createRoleSchema))));
