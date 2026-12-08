import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getSupplierPayment } from "@/services/supplier-payment.service";

export const GET = withApi<{ id: string }>({ permission: "purchases.view" }, async ({ ctx, params }) => getSupplierPayment(ctx.user, uuid.parse(params.id)));
