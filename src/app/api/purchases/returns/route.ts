import { withApi, parseBody, parseQuery, created, ApiResult } from "@/lib/api/handler";
import { purchaseReturnListQuery, purchaseReturnSchema } from "@/lib/validations/purchases";
import { createPurchaseReturn, listPurchaseReturns } from "@/services/purchase-return.service";

export const GET = withApi({ permission: "purchases.view" }, async ({ req, ctx }) => listPurchaseReturns(ctx.user, parseQuery(req, purchaseReturnListQuery)));

/** Send goods back to the supplier. 201 when posted; 200 for a repeated submit. */
export const POST = withApi({ permission: "returns.purchases" }, async ({ req, ctx }) => {
  const saved = await createPurchaseReturn(ctx, await parseBody(req, purchaseReturnSchema));
  return saved.replayed ? new ApiResult(saved) : created(saved);
});
