import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { paymentMethodInputSchema } from "@/lib/validations/payment-methods";
import { updatePaymentMethod } from "@/services/payment-method.service";

export const PATCH = withApi<{ id: string }>({ permission: "settings.manage" }, async ({ req, ctx, params }) => {
  return updatePaymentMethod(ctx, uuid.parse(params.id), await parseBody(req, paymentMethodInputSchema));
});
