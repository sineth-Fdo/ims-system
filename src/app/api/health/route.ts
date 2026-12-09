import { withPublicApi } from "@/lib/api/handler";
import { prisma } from "@/lib/prisma";

/**
 * GET /api/health → { status: "ok" } when the app can reach its database; 503 (logged, with
 * Retry-After) when it cannot. For uptime monitors (UptimeRobot, Better Stack, …). Public on
 * purpose, so it answers nothing sensitive: no version, no configuration, no counts. The proxy
 * skips the session refresh for this path.
 */
export const GET = withPublicApi(async () => {
  const started = Date.now();
  await prisma.$queryRaw`SELECT 1`;
  return { status: "ok", database: "ok", latencyMs: Date.now() - started };
});
