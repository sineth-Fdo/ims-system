import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { imageOrderSchema } from "@/lib/validations/catalog";
import { setImageOrder } from "@/services/product-image.service";

export const PUT = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  const { imageIds } = await parseBody(req, imageOrderSchema);
  await setImageOrder(ctx, uuid.parse(params.id), imageIds);
  return { ok: true };
});
