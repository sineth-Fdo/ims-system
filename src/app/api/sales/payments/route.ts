import { withApi, parseBody, parseQuery, created, ApiResult } from "@/lib/api/handler";
import { customerPaymentListQuery, customerPaymentSchema } from "@/lib/validations/credit";
import { listCustomerPayments, recordCustomerPayment } from "@/services/customer-payment.service";

export const GET = withApi({ permission: "customers.view" }, async ({ req, ctx }) => listCustomerPayments(ctx.user, parseQuery(req, customerPaymentListQuery)));

/** Record money a customer paid against their account. 201 when recorded; 200 for a repeated submit. */
export const POST = withApi({ permission: "customer_payments.manage" }, async ({ req, ctx }) => {
  const saved = await recordCustomerPayment(ctx, await parseBody(req, customerPaymentSchema));
  return saved.replayed ? new ApiResult(saved) : created(saved);
});
