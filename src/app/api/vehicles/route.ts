import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { vehicleInputSchema, vehicleListQuery } from "@/lib/validations/vehicles";
import { createVehicle, listVehicles } from "@/services/vehicle.service";

export const GET = withApi({ permission: "products.view" }, async ({ req, ctx }) => listVehicles(ctx.user, parseQuery(req, vehicleListQuery)));

export const POST = withApi({ permission: "products.manage" }, async ({ req, ctx }) => {
  return created(await createVehicle(ctx, await parseBody(req, vehicleInputSchema)));
});
