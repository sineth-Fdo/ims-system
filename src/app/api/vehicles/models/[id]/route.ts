import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { modelInputSchema } from "@/lib/validations/vehicles";
import { updateModel } from "@/services/vehicle.service";

export const PATCH = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return updateModel(ctx, uuid.parse(params.id), await parseBody(req, modelInputSchema));
});
