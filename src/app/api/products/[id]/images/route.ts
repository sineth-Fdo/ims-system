import { withApi, parseBody, created } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { imageConfirmSchema } from "@/lib/validations/catalog";
import { confirmImageUpload } from "@/services/product-image.service";

/** Confirm an upload made with a URL from ./upload-url. */
export const POST = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return created(await confirmImageUpload(ctx, uuid.parse(params.id), await parseBody(req, imageConfirmSchema)));
});
