import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { vehicleInputSchema } from "@/lib/validations/vehicles";
import { deleteVehicle, updateVehicle } from "@/services/vehicle.service";

export const PATCH = withApi<{ id: string }>({ permission: "products.manage" }, async ({ req, ctx, params }) => {
  return updateVehicle(ctx, uuid.parse(params.id), await parseBody(req, vehicleInputSchema));
});

export const DELETE = withApi<{ id: string }>({ permission: "products.manage" }, async ({ ctx, params }) => {
  await deleteVehicle(ctx, uuid.parse(params.id));
  return { deleted: true };
});
