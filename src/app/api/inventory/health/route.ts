import { withApi } from "@/lib/api/handler";
import { checkStockLedger } from "@/services/inventory.service";

/** Reconciliation: every stock level must equal the sum of its ledger. Run on demand. */
export const GET = withApi({ permission: "inventory.adjust" }, async ({ ctx }) => checkStockLedger(ctx.user));
