import { withApi, parseBody } from "@/lib/api/handler";
import { newPasswordSchema } from "@/lib/validations/auth";
import { changeOwnPassword } from "@/services/auth.service";

/** Change the signed-in user's own password (also used to finish a reset link). */
export const POST = withApi({}, async ({ req, ctx }) => {
  const { password } = await parseBody(req, newPasswordSchema);
  await changeOwnPassword(ctx, password);
  return { ok: true };
});
