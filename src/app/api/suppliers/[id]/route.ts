import { withApi, parseBody } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { supplierInputSchema } from "@/lib/validations/parties";
import { getSupplier, updateSupplier } from "@/services/supplier.service";

export const GET = withApi<{ id: string }>({ permission: "suppliers.view" }, async ({ ctx, params }) => getSupplier(ctx.user, uuid.parse(params.id)));

export const PATCH = withApi<{ id: string }>({ permission: "suppliers.manage" }, async ({ req, ctx, params }) => {
  return updateSupplier(ctx, uuid.parse(params.id), await parseBody(req, supplierInputSchema));
});
