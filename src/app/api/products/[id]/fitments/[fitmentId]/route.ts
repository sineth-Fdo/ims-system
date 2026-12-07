import { withApi } from "@/lib/api/handler";
import { uuid } from "@/lib/validations/common";
import { removeFitment } from "@/services/fitment.service";

export const DELETE = withApi<{ id: string; fitmentId: string }>({ permission: "products.manage" }, async ({ ctx, params }) => {
  await removeFitment(ctx, uuid.parse(params.id), uuid.parse(params.fitmentId));
  return { deleted: true };
});
