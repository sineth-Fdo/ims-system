import { withApi, parseBody } from "@/lib/api/handler";
import { reasonSchema, uuid } from "@/lib/validations/common";
import { voidCustomerPayment } from "@/services/customer-payment.service";

/** Void a customer payment (a mistake or a bounced cheque): it stays on record and the invoices it paid are owed again. */
export const POST = withApi<{ id: string }>({ permission: "customer_payments.void" }, async ({ req, ctx, params }) =>
  voidCustomerPayment(ctx, uuid.parse(params.id), await parseBody(req, reasonSchema)),
);
