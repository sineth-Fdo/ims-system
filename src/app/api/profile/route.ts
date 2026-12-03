import { withApi, parseBody } from "@/lib/api/handler";
import { updateOwnProfileSchema } from "@/lib/validations/users";
import { updateOwnProfile } from "@/services/user.service";

export const PATCH = withApi({}, async ({ req, ctx }) => {
  return updateOwnProfile(ctx, await parseBody(req, updateOwnProfileSchema));
});
