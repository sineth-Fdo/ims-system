import { withPublicApi, parseBody } from "@/lib/api/handler";
import { forgotPasswordSchema } from "@/lib/validations/auth";
import { requestPasswordReset } from "@/services/auth.service";

export const POST = withPublicApi(async ({ req, meta }) => {
  const { email } = await parseBody(req, forgotPasswordSchema);
  await requestPasswordReset(meta, email);
  // Same response whether or not the email exists.
  return { ok: true };
});
