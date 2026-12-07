import { z } from "zod";
import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { imageUploadRequestSchema } from "@/lib/validations/catalog";
import { STORED_TYPES } from "@/lib/storage/constants";
import { confirmLogo, createLogoUploadTarget, removeLogo } from "@/services/shop-logo.service";

/** Step 1: get a one-time upload URL for a new logo. */
export const POST = withApi({ permission: "settings.manage" }, async ({ req, ctx }) => {
  const { contentType } = await parseBody(req, imageUploadRequestSchema);
  return createLogoUploadTarget(ctx, contentType);
});

/** Step 2: confirm the uploaded logo; it replaces the current one. */
export const PUT = withApi({ permission: "settings.manage" }, async ({ req, ctx }) => {
  return confirmLogo(ctx, await parseBody(req, z.object({ logoId: uuid, contentType: z.enum(STORED_TYPES) })));
});

export const DELETE = withApi({ permission: "settings.manage" }, async ({ ctx }) => {
  await removeLogo(ctx);
  return { deleted: true };
});
