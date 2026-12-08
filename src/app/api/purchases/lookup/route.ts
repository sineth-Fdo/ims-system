import { withApi, parseQuery } from "@/lib/api/handler";
import { purchaseLookupQuery } from "@/lib/validations/purchases";
import { lookupPurchaseProducts } from "@/services/inventory.service";

/** Product picker for the purchase form: ?q=words or ?ids=a,b,c. */
export const GET = withApi({ permission: "purchases.manage" }, async ({ req, ctx }) => lookupPurchaseProducts(ctx.user, parseQuery(req, purchaseLookupQuery)));
