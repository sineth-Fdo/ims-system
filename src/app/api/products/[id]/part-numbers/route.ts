import { withApi, parseBody, created } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { partNumberInputSchema } from "@/lib/validations/catalog";
import { addPartNumber } from "@/services/product.service";

export const POST = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return created(await addPartNumber(ctx, uuid.parse(params.id), await parseBody(req, partNumberInputSchema)));
});
