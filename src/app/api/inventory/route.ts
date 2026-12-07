import { withApi, parseQuery } from "@/lib/api/handler";
import { stockListQuery } from "@/lib/validations/inventory";
import { listStockLevels } from "@/services/inventory.service";

/** Stock levels per product (sellable and damaged), with low / out-of-stock filters. */
export const GET = withApi({ permission: "inventory.view" }, async ({ req, ctx }) => listStockLevels(ctx.user, parseQuery(req, stockListQuery)));
