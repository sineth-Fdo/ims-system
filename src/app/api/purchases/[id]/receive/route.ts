import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { receivePurchaseSchema } from "@/lib/validations/purchases";
import { receivePurchase } from "@/services/purchase.service";

/** Bring the goods into stock and post the bill to the supplier's account, optionally with a payment. */
export const POST = withApi<{ id: string }>({ permission: "purchases.manage" }, async ({ req, ctx, params }) =>
  receivePurchase(ctx, uuid.parse(params.id), await parseBody(req, receivePurchaseSchema)),
);
