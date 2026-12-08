import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { engineInputSchema } from "@/lib/validations/vehicles";
import { updateEngine, deleteEngine } from "@/services/vehicle.service";

export const PATCH = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return updateEngine(ctx, uuid.parse(params.id), await parseBody(req, engineInputSchema));
});

export const DELETE = withApi<{ id: string }>({ permission: "products.manage" }, async ({ ctx, params }) => {
  await deleteEngine(ctx, uuid.parse(params.id));
  return { deleted: true };
});
