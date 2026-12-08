import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { reasonSchema } from "@/lib/validations/purchases";
import { voidOpeningBalance } from "@/services/supplier-payment.service";

/** Void an opening balance entered by mistake. Only while nothing has been paid against it. */
export const POST = withApi<{ id: string }>({ permission: "supplier_payments.manage" }, async ({ req, ctx, params }) =>
  voidOpeningBalance(ctx, uuid.parse(params.id), await parseBody(req, reasonSchema)),
);
