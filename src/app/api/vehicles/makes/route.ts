import { z } from "zod";
import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { makeInputSchema } from "@/lib/validations/vehicles";
import { createMake, listMakes } from "@/services/vehicle.service";

const query = z.object({ includeInactive: z.enum(["true", "false"]).optional() });

export const GET = withApi({ permission: "products.view" }, async ({ req, ctx }) => {
  return listMakes(ctx.user, { includeInactive: parseQuery(req, query).includeInactive === "true" });
});

export const POST = withApi({ permission: "products.manage" }, async ({ req, ctx }) => {
  return created(await createMake(ctx, await parseBody(req, makeInputSchema)));
});
