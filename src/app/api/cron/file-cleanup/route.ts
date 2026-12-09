import { withCronApi } from "@/lib/api/handler";
import { logger } from "@/lib/logger";
import { runFileCleanup } from "@/services/file-cleanup.service";

/**
 * Daily: delete image files that were uploaded but never confirmed, or whose deletion failed.
 * Scheduled in vercel.json; Vercel sends the CRON_SECRET. Runs until nothing is due or about
 * 50 seconds have passed (the next run continues).
 */
export const maxDuration = 60;

export const GET = withCronApi(async () => {
  const started = Date.now();
  const total = { checked: 0, deleted: 0, inUse: 0, remaining: false };
  do {
    const run = await runFileCleanup();
    total.checked += run.checked;
    total.deleted += run.deleted;
    total.inUse += run.inUse;
    total.remaining = run.remaining;
  } while (total.remaining && Date.now() - started < 50_000);
  logger.info("cron.file_cleanup", total);
  return total;
});
