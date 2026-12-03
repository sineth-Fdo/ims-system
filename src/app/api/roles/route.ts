import { withApi } from "@/lib/api/handler";
import { listRoles } from "@/services/role.service";

export const GET = withApi({ permission: "users.view" }, async ({ ctx }) => listRoles(ctx.user));
