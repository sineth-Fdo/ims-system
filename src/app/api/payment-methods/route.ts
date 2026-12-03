import { z } from "zod";
import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { paymentMethodInputSchema } from "@/lib/validations/payment-methods";
import { createPaymentMethod, listPaymentMethods } from "@/services/payment-method.service";

const query = z.object({ includeInactive: z.enum(["true", "false"]).optional() });

export const GET = withApi({}, async ({ req, ctx }) => {
  const { includeInactive } = parseQuery(req, query);
  return listPaymentMethods(ctx.user, { includeInactive: includeInactive === "true" });
});

export const POST = withApi({ permission: "settings.manage" }, async ({ req, ctx }) => {
  return created(await createPaymentMethod(ctx, await parseBody(req, paymentMethodInputSchema)));
});
