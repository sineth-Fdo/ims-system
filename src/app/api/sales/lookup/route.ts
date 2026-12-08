import { withApi, parseQuery } from "@/lib/api/handler";
import { saleLookupQuery } from "@/lib/validations/sales";
import { lookupSaleProducts } from "@/services/sale.service";

/** Product search for the till: ?q=words / barcode, or ?ids=a,b,c to refresh a saved cart. */
export const GET = withApi({ permission: "sales.create" }, async ({ req, ctx }) => lookupSaleProducts(ctx.user, parseQuery(req, saleLookupQuery)));
