import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { makeInputSchema } from "@/lib/validations/vehicles";
import { updateMake, deleteMake } from "@/services/vehicle.service";

export const PATCH = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return updateMake(ctx, uuid.parse(params.id), await parseBody(req, makeInputSchema));
});

export const DELETE = withApi<{ id: string }>({ permission: "products.manage" }, async ({ ctx, params }) => {
  await deleteMake(ctx, uuid.parse(params.id));
  return { deleted: true };
});
