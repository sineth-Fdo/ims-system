import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { setUserPasswordSchema } from "@/lib/validations/users";
import { setUserPassword } from "@/services/user.service";

export const POST = withApi<{ id: string }>({ permission: "users.manage" }, async ({ req, ctx, params }) => {
  const { password } = await parseBody(req, setUserPasswordSchema);
  await setUserPassword(ctx, uuid.parse(params.id), password);
  return { ok: true };
});
