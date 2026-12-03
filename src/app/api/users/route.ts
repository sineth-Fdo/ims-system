import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { createUserSchema, userListQuery } from "@/lib/validations/users";
import { createUser, listUsers } from "@/services/user.service";

export const GET = withApi({ permission: "users.view" }, async ({ req, ctx }) => {
  return listUsers(ctx.user, parseQuery(req, userListQuery));
});

export const POST = withApi({ permission: "users.manage" }, async ({ req, ctx }) => {
  const input = await parseBody(req, createUserSchema);
  return created(await createUser(ctx, input));
});
