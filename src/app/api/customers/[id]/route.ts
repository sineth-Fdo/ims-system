import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { customerInputSchema } from "@/lib/validations/parties";
import { getCustomer, updateCustomer } from "@/services/customer.service";

export const GET = withApi<{ id: string }>({ permission: "customers.view" }, async ({ ctx, params }) => getCustomer(ctx.user, uuid.parse(params.id)));

export const PATCH = withApi<{ id: string }>({ permission: "customers.manage" }, async ({ req, ctx, params }) => {
  return updateCustomer(ctx, uuid.parse(params.id), await parseBody(req, customerInputSchema));
});
