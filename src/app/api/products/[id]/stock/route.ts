import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getProductStock } from "@/services/inventory.service";

/** Stock of one product at each location. */
export const GET = withApi<{ id: string }>({ permission: "inventory.view" }, async ({ ctx, params }) => getProductStock(ctx.user, uuid.parse(params.id)));
