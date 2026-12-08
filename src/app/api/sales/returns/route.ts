import { withApi, parseBody, parseQuery, created, ApiResult } from "@/lib/api/handler";
import { salesReturnListQuery, salesReturnSchema } from "@/lib/validations/sales";
import { createSalesReturn, listSalesReturns } from "@/services/sales-return.service";

export const GET = withApi({ permission: "sales.view" }, async ({ req, ctx }) => listSalesReturns(ctx.user, parseQuery(req, salesReturnListQuery)));

/** Take goods back from a customer. 201 when posted; 200 for a repeated submit. */
export const POST = withApi({ permission: "returns.sales" }, async ({ req, ctx }) => {
  const saved = await createSalesReturn(ctx, await parseBody(req, salesReturnSchema));
  return saved.replayed ? new ApiResult(saved) : created(saved);
});
