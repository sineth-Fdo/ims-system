import { z } from "zod";
import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { modelInputSchema } from "@/lib/validations/vehicles";
import { createModel, listModels } from "@/services/vehicle.service";

const query = z.object({ makeId: z.uuid().optional(), includeInactive: z.enum(["true", "false"]).optional() });

export const GET = withApi({ permission: "products.view" }, async ({ req, ctx }) => {
  const { makeId, includeInactive } = parseQuery(req, query);
  return listModels(ctx.user, { makeId, includeInactive: includeInactive === "true" });
});

export const POST = withApi({ permission: "products.manage" }, async ({ req, ctx }) => {
  return created(await createModel(ctx, await parseBody(req, modelInputSchema)));
});
