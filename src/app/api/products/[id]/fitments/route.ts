import { withApi, parseBody, created } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { compatibilityInputSchema } from "@/lib/validations/vehicles";
import { addFitment } from "@/services/fitment.service";

export const POST = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return created(await addFitment(ctx, uuid.parse(params.id), await parseBody(req, compatibilityInputSchema)));
});
