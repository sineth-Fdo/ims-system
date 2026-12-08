import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { getSupplierAccount } from "@/services/supplier-account.service";

export const GET = withApi<{ id: string }>({ permission: "purchases.view" }, async ({ ctx, params }) => getSupplierAccount(ctx.user, uuid.parse(params.id)));
