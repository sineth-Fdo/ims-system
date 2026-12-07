import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getAdjustment } from "@/services/stock-adjustment.service";

export const GET = withApi<{ id: string }>({ permission: "inventory.view" }, async ({ ctx, params }) => getAdjustment(ctx.user, uuid.parse(params.id)));
