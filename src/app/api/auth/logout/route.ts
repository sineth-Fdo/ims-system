import { withPublicApi } from "@/lib/api/handler";
import { getCurrentUser } from "@/lib/auth/session";
import { logout } from "@/services/auth.service";

export const POST = withPublicApi(async ({ meta }) => {
  const user = await getCurrentUser();
  await logout(user ? { ...meta, user } : { ...meta, user: null });
  return { ok: true };
});
