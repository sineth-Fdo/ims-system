import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { brandInputSchema, brandListQuery } from "@/lib/validations/catalog";
import { createBrand, listBrands } from "@/services/brand.service";

export const GET = withApi({ permission: "products.view" }, async ({ req, ctx }) => listBrands(ctx.user, parseQuery(req, brandListQuery)));

export const POST = withApi({ permission: "products.manage" }, async ({ req, ctx }) => {
  return created(await createBrand(ctx, await parseBody(req, brandInputSchema)));
});
