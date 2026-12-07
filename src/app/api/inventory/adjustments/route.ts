import { withApi, parseBody, parseQuery, created, ApiResult } from "@/lib/api/handler";
import { adjustmentInputSchema, adjustmentListQuery } from "@/lib/validations/inventory";
import { listAdjustments, postAdjustment } from "@/services/stock-adjustment.service";

export const GET = withApi({ permission: "inventory.view" }, async ({ req, ctx }) => listAdjustments(ctx.user, parseQuery(req, adjustmentListQuery)));

/** Post an adjustment. 201 when posted; 200 when the same submit (idempotency key) was already posted. */
export const POST = withApi({ permission: "inventory.adjust" }, async ({ req, ctx }) => {
  const posted = await postAdjustment(ctx, await parseBody(req, adjustmentInputSchema));
  return posted.replayed ? new ApiResult(posted) : created(posted);
});
