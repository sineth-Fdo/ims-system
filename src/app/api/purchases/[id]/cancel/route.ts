import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { reasonSchema } from "@/lib/validations/purchases";
import { cancelPurchase } from "@/services/purchase.service";

export const POST = withApi<{ id: string }>({ permission: "purchases.manage" }, async ({ req, ctx, params }) =>
  cancelPurchase(ctx, uuid.parse(params.id), await parseBody(req, reasonSchema)),
);
