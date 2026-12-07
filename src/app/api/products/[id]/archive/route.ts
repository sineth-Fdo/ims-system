import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { archiveInputSchema } from "@/lib/validations/catalog";
import { setProductArchived } from "@/services/product.service";

export const POST = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  const { archived } = await parseBody(req, archiveInputSchema);
  return setProductArchived(ctx, uuid.parse(params.id), archived);
});
