import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getCustomerAccount } from "@/services/customer-account.service";

/** Balance, credit limit, available credit and overdue amount (the till shows it when a customer is chosen). */
export const GET = withApi<{ id: string }>({ permission: "customers.view" }, async ({ ctx, params }) => getCustomerAccount(ctx.user, uuid.parse(params.id)));
