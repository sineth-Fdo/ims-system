import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { productInputSchema } from "@/lib/validations/catalog";
import { getProduct, updateProduct } from "@/services/product.service";

export const GET = withApi<{ id: string }>({ permission: "products.view" }, async ({ ctx, params }) => getProduct(ctx.user, uuid.parse(params.id)));

export const PATCH = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return updateProduct(ctx, uuid.parse(params.id), await parseBody(req, productInputSchema));
});
