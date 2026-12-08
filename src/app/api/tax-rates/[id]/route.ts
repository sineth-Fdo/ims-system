import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { taxRateInputSchema } from "@/lib/validations/sales";
import { updateTaxRate } from "@/services/tax-rate.service";

export const PATCH = withApi<{ id: string }>({ permission: "settings.manage" }, async ({ req, ctx, params }) =>
  updateTaxRate(ctx, uuid.parse(params.id), await parseBody(req, taxRateInputSchema)),
);
