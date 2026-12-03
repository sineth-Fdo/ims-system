import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { setUserActiveSchema } from "@/lib/validations/users";
import { setUserActive } from "@/services/user.service";

export const POST = withApi<{ id: string }>({ permission: "users.manage" }, async ({ req, ctx, params }) => {
  const { isActive } = await parseBody(req, setUserActiveSchema);
  return setUserActive(ctx, uuid.parse(params.id), isActive);
});
