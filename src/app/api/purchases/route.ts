import { withApi, parseBody, parseQuery, created, ApiResult } from "@/lib/api/handler";
import { purchaseCreateSchema, purchaseListQuery } from "@/lib/validations/purchases";
import { createPurchase, listPurchases } from "@/services/purchase.service";

export const GET = withApi({ permission: "purchases.view" }, async ({ req, ctx }) => listPurchases(ctx.user, parseQuery(req, purchaseListQuery)));

/** Save a new draft. 201 when created; 200 when the same submit (idempotency key) was already saved. */
export const POST = withApi({ permission: "purchases.manage" }, async ({ req, ctx }) => {
  const saved = await createPurchase(ctx, await parseBody(req, purchaseCreateSchema));
  return saved.replayed ? new ApiResult(saved) : created(saved);
});
