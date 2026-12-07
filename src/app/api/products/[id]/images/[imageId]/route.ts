import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { deleteProductImage } from "@/services/product-image.service";

export const DELETE = withApi<{ id: string; imageId: string }>({ permission: "products.manage" }, async ({ ctx, params }) => {
  await deleteProductImage(ctx, uuid.parse(params.id), uuid.parse(params.imageId));
  return { deleted: true };
});
