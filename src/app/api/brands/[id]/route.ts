import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { brandInputSchema } from "@/lib/validations/catalog";
import { deleteBrand, updateBrand } from "@/services/brand.service";

export const PATCH = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return updateBrand(ctx, uuid.parse(params.id), await parseBody(req, brandInputSchema));
});

export const DELETE = withApi<{ id: string }>({ permission: "products.manage" }, async ({ ctx, params }) => {
  await deleteBrand(ctx, uuid.parse(params.id));
  return { deleted: true };
});
