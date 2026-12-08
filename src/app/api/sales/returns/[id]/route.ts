import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getSalesReturn } from "@/services/sales-return.service";

export const GET = withApi<{ id: string }>({ permission: "sales.view" }, async ({ ctx, params }) => getSalesReturn(ctx.user, uuid.parse(params.id)));
