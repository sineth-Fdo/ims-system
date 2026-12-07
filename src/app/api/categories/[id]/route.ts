import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { categoryInputSchema } from "@/lib/validations/catalog";
import { deleteCategory, updateCategory } from "@/services/category.service";

export const PATCH = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return updateCategory(ctx, uuid.parse(params.id), await parseBody(req, categoryInputSchema));
});

export const DELETE = withApi<{ id: string }>({ permission: "products.manage" }, async ({ ctx, params }) => {
  await deleteCategory(ctx, uuid.parse(params.id));
  return { deleted: true };
});
