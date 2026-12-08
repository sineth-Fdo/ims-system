import { withApi, parseBody, parseQuery, created, ApiResult } from "@/lib/api/handler";
import { saleCreateSchema, saleListQuery } from "@/lib/validations/sales";
import { createSale, listSales } from "@/services/sale.service";

export const GET = withApi({ permission: "sales.view" }, async ({ req, ctx }) => listSales(ctx.user, parseQuery(req, saleListQuery)));

/** Complete a sale at the till. 201 when completed; 200 for a repeated submit (same idempotency key). */
export const POST = withApi({ permission: "sales.create" }, async ({ req, ctx }) => {
  const saved = await createSale(ctx, await parseBody(req, saleCreateSchema));
  return saved.replayed ? new ApiResult(saved) : created(saved);
});
