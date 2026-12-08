import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { modelInputSchema } from "@/lib/validations/vehicles";
import { updateModel, deleteModel } from "@/services/vehicle.service";

export const PATCH = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return updateModel(ctx, uuid.parse(params.id), await parseBody(req, modelInputSchema));
});

export const DELETE = withApi<{ id: string }>({ permission: "products.manage" }, async ({ ctx, params }) => {
  await deleteModel(ctx, uuid.parse(params.id));
  return { deleted: true };
});
