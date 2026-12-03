import { withApi } from "@/lib/api/handler";
import { NotFoundError, AppError } from "@/lib/errors";
import { isSettingKey } from "@/lib/settings/definitions";
import { updateSetting } from "@/services/settings.service";

export const PUT = withApi<{ key: string }>({ permission: "settings.manage" }, async ({ req, ctx, params }) => {
  if (!isSettingKey(params.key)) throw new NotFoundError("Setting");
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new AppError(400, "INVALID_JSON", "The request body is not valid JSON.");
  }
  // The setting's own zod schema validates the body inside the service.
  return updateSetting(ctx, params.key, body);
});
