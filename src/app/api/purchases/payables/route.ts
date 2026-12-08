import { withApi, parseQuery } from "@/lib/api/handler";
import { payablesQuery } from "@/lib/validations/purchases";
import { listPayables } from "@/services/supplier-account.service";

/** Suppliers the shop owes money to, most overdue first. */
export const GET = withApi({ permission: "purchases.view" }, async ({ req, ctx }) => listPayables(ctx.user, parseQuery(req, payablesQuery)));
