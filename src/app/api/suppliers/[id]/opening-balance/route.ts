import { withApi, parseBody, created } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { openingBalanceSchema } from "@/lib/validations/purchases";
import { createOpeningBalance } from "@/services/supplier-payment.service";

/** What the shop already owed this supplier before using the system. Once per supplier. */
export const POST = withApi<{ id: string }>({ permission: "supplier_payments.manage" }, async ({ req, ctx, params }) =>
  created(await createOpeningBalance(ctx, uuid.parse(params.id), await parseBody(req, openingBalanceSchema))),
);
