import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { imageUploadRequestSchema } from "@/lib/validations/catalog";
import { createImageUploadTarget } from "@/services/product-image.service";

export const POST = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  const { contentType } = await parseBody(req, imageUploadRequestSchema);
  return createImageUploadTarget(ctx, uuid.parse(params.id), contentType);
});
