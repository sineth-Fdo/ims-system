import { z } from "zod";
import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { taxRateInputSchema } from "@/lib/validations/sales";
import { createTaxRate, listTaxRates } from "@/services/tax-rate.service";

const query = z.object({ includeInactive: z.enum(["true", "false"]).optional() });

export const GET = withApi({}, async ({ req, ctx }) => {
  const { includeInactive } = parseQuery(req, query);
  return listTaxRates(ctx.user, { includeInactive: includeInactive === "true" });
});

export const POST = withApi({ permission: "settings.manage" }, async ({ req, ctx }) => created(await createTaxRate(ctx, await parseBody(req, taxRateInputSchema))));
