import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { purchaseUpdateSchema } from "@/lib/validations/purchases";
import { getPurchase, updatePurchase } from "@/services/purchase.service";

export const GET = withApi<{ id: string }>({ permission: "purchases.view" }, async ({ ctx, params }) => getPurchase(ctx.user, uuid.parse(params.id)));

/** Replace a draft's details and lines. Only drafts can be edited. */
export const PUT = withApi<{ id: string }>({ permission: "purchases.manage" }, async ({ req, ctx, params }) =>
  updatePurchase(ctx, uuid.parse(params.id), await parseBody(req, purchaseUpdateSchema)),
);
