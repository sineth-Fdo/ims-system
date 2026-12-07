import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { customerInputSchema, partyListQuery } from "@/lib/validations/parties";
import { createCustomer, listCustomers } from "@/services/customer.service";

export const GET = withApi({ permission: "customers.view" }, async ({ req, ctx }) => listCustomers(ctx.user, parseQuery(req, partyListQuery)));

export const POST = withApi({ permission: "customers.manage" }, async ({ req, ctx }) => {
  return created(await createCustomer(ctx, await parseBody(req, customerInputSchema)));
});
