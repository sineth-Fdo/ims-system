import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { removePartNumber } from "@/services/product.service";

export const DELETE = withApi<{ id: string; partNumberId: string }>({ permission: "products.manage" }, async ({ ctx, params }) => {
  await removePartNumber(ctx, uuid.parse(params.id), uuid.parse(params.partNumberId));
  return { deleted: true };
});
