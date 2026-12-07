import { withApi, parseBody, parseQuery, created } from "@/lib/api/handler";
import { supplierInputSchema, partyListQuery } from "@/lib/validations/parties";
import { createSupplier, listSuppliers } from "@/services/supplier.service";

export const GET = withApi({ permission: "suppliers.view" }, async ({ req, ctx }) => listSuppliers(ctx.user, parseQuery(req, partyListQuery)));

export const POST = withApi({ permission: "suppliers.manage" }, async ({ req, ctx }) => {
  return created(await createSupplier(ctx, await parseBody(req, supplierInputSchema)));
});
