import { withApi, parseQuery } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { customerStatementQuery } from "@/lib/validations/credit";
import { getCustomerStatement } from "@/services/customer-account.service";

/** Account statement for ?from=YYYY-MM-DD&to=YYYY-MM-DD, with the balance brought forward. */
export const GET = withApi<{ id: string }>({ permission: "customers.view" }, async ({ req, ctx, params }) =>
  getCustomerStatement(ctx.user, uuid.parse(params.id), parseQuery(req, customerStatementQuery)),
);
