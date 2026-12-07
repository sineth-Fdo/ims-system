import { withApi, parseQuery } from "@/lib/api/handler";
import { findPartsQuery } from "@/lib/validations/vehicles";
import { findPartsForVehicle } from "@/services/fitment.service";

/** Parts that fit a vehicle: ?makeId&modelId[&year][&engineId][&vehicleId][&q]. */
export const GET = withApi({ permission: "products.view" }, async ({ req, ctx }) => findPartsForVehicle(ctx.user, parseQuery(req, findPartsQuery)));
