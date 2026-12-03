import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { updateUserSchema } from "@/lib/validations/users";
import { getUser, updateUser } from "@/services/user.service";

export const GET = withApi<{ id: string }>({ permission: "users.view" }, async ({ ctx, params }) => {
  return getUser(ctx.user, uuid.parse(params.id));
});

export const PATCH = withApi<{ id: string }>({ permission: "users.manage" }, async ({ req, ctx, params }) => {
  const input = await parseBody(req, updateUserSchema);
  return updateUser(ctx, uuid.parse(params.id), input);
});
