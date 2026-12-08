import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getCustomerOpenInvoices } from "@/services/customer-payment.service";

/** Invoices still to be paid, oldest first (the payment form). */
export const GET = withApi<{ id: string }>({ permission: "customers.view" }, async ({ ctx, params }) => getCustomerOpenInvoices(ctx.user, uuid.parse(params.id)));
