import { withApi, parseQuery } from "@/lib/api/handler";
import { openingCandidatesQuery } from "@/lib/validations/inventory";
import { listOpeningCandidates } from "@/services/inventory.service";

/** Products that never had stock movements, for entering opening stock. */
export const GET = withApi({ permission: "inventory.adjust" }, async ({ req, ctx }) => listOpeningCandidates(ctx.user, parseQuery(req, openingCandidatesQuery)));
