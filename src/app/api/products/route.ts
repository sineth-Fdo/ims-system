import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { productInputSchema, productListQuery } from "@/lib/validations/catalog";
import { createProduct, listProducts } from "@/services/product.service";

export const GET = withApi({ permission: "products.view" }, async ({ req, ctx }) => listProducts(ctx.user, parseQuery(req, productListQuery)));

export const POST = withApi({ permission: "products.manage" }, async ({ req, ctx }) => {
  return created(await createProduct(ctx, await parseBody(req, productInputSchema)));
});
