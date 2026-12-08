import { withApi, parseBody, created } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { customerOpeningBalanceSchema } from "@/lib/validations/credit";
import { createCustomerOpeningBalance } from "@/services/customer-payment.service";

/** What the customer already owed before the shop used the system. Once per customer. */
export const POST = withApi<{ id: string }>({ permission: "credit.adjust" }, async ({ req, ctx, params }) =>
  created(await createCustomerOpeningBalance(ctx, uuid.parse(params.id), await parseBody(req, customerOpeningBalanceSchema))),
);
