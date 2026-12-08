import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getPurchaseReturn } from "@/services/purchase-return.service";

export const GET = withApi<{ id: string }>({ permission: "purchases.view" }, async ({ ctx, params }) => getPurchaseReturn(ctx.user, uuid.parse(params.id)));
