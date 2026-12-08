import { withApi, parseBody } from "@/lib/api/handler";
import { reasonSchema, uuid } from "@/lib/validations/common";
import { voidCustomerOpeningBalance } from "@/services/customer-payment.service";

/** Void an opening balance entered by mistake. Only while nothing has been paid against it. */
export const POST = withApi<{ id: string }>({ permission: "credit.adjust" }, async ({ req, ctx, params }) =>
  voidCustomerOpeningBalance(ctx, uuid.parse(params.id), await parseBody(req, reasonSchema)),
);
