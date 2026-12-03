import { z } from "zod";
import { withApi, parseQuery } from "@/lib/api/handler";
import { paginationQuery, uuid } from "@/lib/validations/common";
import { listAuditLogs } from "@/services/audit.service";

const query = paginationQuery.extend({ entityType: z.string().max(60).optional(), userId: uuid.optional() });

export const GET = withApi({ permission: "audit.view" }, async ({ req, ctx }) => {
  return listAuditLogs(ctx.user, parseQuery(req, query));
});
