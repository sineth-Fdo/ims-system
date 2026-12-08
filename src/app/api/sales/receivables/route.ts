import { withApi, parseQuery } from "@/lib/api/handler";
import { receivablesQuery } from "@/lib/validations/credit";
import { listReceivables } from "@/services/customer-account.service";

/** Customers who owe the shop money, with an ageing breakdown, most overdue first. */
export const GET = withApi({ permission: "customers.view" }, async ({ req, ctx }) => listReceivables(ctx.user, parseQuery(req, receivablesQuery)));
