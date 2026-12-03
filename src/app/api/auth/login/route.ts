import { withPublicApi, parseBody } from "@/lib/api/handler";
import { loginSchema } from "@/lib/validations/auth";
import { login } from "@/services/auth.service";

export const POST = withPublicApi(async ({ req, meta }) => {
  const input = await parseBody(req, loginSchema);
  const user = await login(meta, input);
  return { id: user.id, fullName: user.fullName, role: user.roleName };
});
