import { withApi, parseBody, created } from "@/lib/api/handler";
import { categoryInputSchema } from "@/lib/validations/catalog";
import { createCategory, listCategories } from "@/services/category.service";

export const GET = withApi({ permission: "products.view" }, async ({ ctx }) => listCategories(ctx.user));

export const POST = withApi({ permission: "products.manage" }, async ({ req, ctx }) => {
  return created(await createCategory(ctx, await parseBody(req, categoryInputSchema)));
});
