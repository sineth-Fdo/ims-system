import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getSale } from "@/services/sale.service";

export const GET = withApi<{ id: string }>({ permission: "sales.view" }, async ({ ctx, params }) => getSale(ctx.user, uuid.parse(params.id)));
