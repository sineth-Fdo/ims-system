import { withApi, parseQuery } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { supplierLedgerQuery } from "@/lib/validations/purchases";
import { listSupplierLedger } from "@/services/supplier-account.service";

/** The supplier's account statement, newest first. */
export const GET = withApi<{ id: string }>({ permission: "purchases.view" }, async ({ req, ctx, params }) =>
  listSupplierLedger(ctx.user, uuid.parse(params.id), parseQuery(req, supplierLedgerQuery)),
);
