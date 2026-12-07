import { withApi, parseBody, created } from "@/lib/api/handler";
import { engineInputSchema } from "@/lib/validations/vehicles";
import { createEngine, listEngines } from "@/services/vehicle.service";

export const GET = withApi({ permission: "products.view" }, async ({ ctx }) => listEngines(ctx.user));

export const POST = withApi({ permission: "products.manage" }, async ({ req, ctx }) => {
  return created(await createEngine(ctx, await parseBody(req, engineInputSchema)));
});
