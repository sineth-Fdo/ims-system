import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { reasonSchema } from "@/lib/validations/purchases";
import { voidSupplierPayment } from "@/services/supplier-payment.service";

/** Void a payment: it stays on record and the bills it paid are owed again. */
export const POST = withApi<{ id: string }>({ permission: "supplier_payments.manage" }, async ({ req, ctx, params }) =>
  voidSupplierPayment(ctx, uuid.parse(params.id), await parseBody(req, reasonSchema)),
);
