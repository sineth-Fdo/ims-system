import { withApi, parseQuery } from "@/lib/api/handler";
import { movementListQuery } from "@/lib/validations/inventory";
import { listMovements } from "@/services/inventory.service";

/** The stock ledger, newest first (filter by product for a stock card). */
export const GET = withApi({ permission: "inventory.view" }, async ({ req, ctx }) => listMovements(ctx.user, parseQuery(req, movementListQuery)));
