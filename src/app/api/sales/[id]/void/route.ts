import { withApi, parseBody } from "@/lib/api/handler";
import { reasonSchema, uuid } from "@/lib/validations/common";
import { voidSale } from "@/services/sale.service";

/** Cancel today's sale: stock comes back at its original cost and the takings drop it. */
export const POST = withApi<{ id: string }>({ permission: "sales.void" }, async ({ req, ctx, params }) =>
  voidSale(ctx, uuid.parse(params.id), await parseBody(req, reasonSchema)),
);
