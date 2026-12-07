import { withApi, parseQuery } from "@/lib/api/handler";
import { stockLookupQuery } from "@/lib/validations/inventory";
import { lookupStockProducts } from "@/services/inventory.service";

/** Product picker for stock adjustments: ?q=words or ?ids=a,b,c. */
export const GET = withApi({ permission: "inventory.view" }, async ({ req, ctx }) => lookupStockProducts(ctx.user, parseQuery(req, stockLookupQuery)));
