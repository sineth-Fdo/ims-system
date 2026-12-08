import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getOpenDocuments } from "@/services/supplier-payment.service";

/** Bills still owed to the supplier, oldest first: what a payment can be applied to. */
export const GET = withApi<{ id: string }>({ permission: "purchases.view" }, async ({ ctx, params }) => getOpenDocuments(ctx.user, uuid.parse(params.id)));
