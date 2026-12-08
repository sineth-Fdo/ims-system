import { withApi, parseBody, parseQuery, created, ApiResult } from "@/lib/api/handler";
import { supplierPaymentListQuery, supplierPaymentSchema } from "@/lib/validations/purchases";
import { listSupplierPayments, recordSupplierPayment } from "@/services/supplier-payment.service";

export const GET = withApi({ permission: "purchases.view" }, async ({ req, ctx }) => listSupplierPayments(ctx.user, parseQuery(req, supplierPaymentListQuery)));

/** Record a payment to a supplier. 201 when recorded; 200 for a repeated submit. */
export const POST = withApi({ permission: "supplier_payments.manage" }, async ({ req, ctx }) => {
  const saved = await recordSupplierPayment(ctx, await parseBody(req, supplierPaymentSchema));
  return saved.replayed ? new ApiResult(saved) : created(saved);
});
