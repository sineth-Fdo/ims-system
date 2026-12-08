import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getCustomerPayment } from "@/services/customer-payment.service";

export const GET = withApi<{ id: string }>({ permission: "customers.view" }, async ({ ctx, params }) => getCustomerPayment(ctx.user, uuid.parse(params.id)));
