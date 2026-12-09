import "server-only";
import { prisma } from "@/lib/prisma";
import { RateLimitError } from "@/lib/errors";

/**
 * Fixed-window rate limiter stored in Postgres, so it works across serverless instances with
 * no extra infrastructure. One atomic upsert per check. Good enough for login and sensitive
 * admin endpoints (low volume); it is not meant for high-traffic public APIs.
 */
export type RateLimitRule = { limit: number; windowSeconds: number };

export const RATE_LIMITS = {
  login: { limit: 10, windowSeconds: 300 },
  passwordReset: { limit: 5, windowSeconds: 900 },
  /** Changing your own password, per user: stops a hijacked session from hammering the auth provider. */
  passwordChange: { limit: 5, windowSeconds: 900 },
  /** Creating and editing users, (de)activating them, resetting passwords, changing role permissions. */
  userAdmin: { limit: 30, windowSeconds: 300 },
  /** Upload URLs (product images and logo), per user: 60 per 10 minutes is far above real use. */
  imageUpload: { limit: 60, windowSeconds: 600 },
  /** Posted stock adjustments, per user. A stock count posts one adjustment for many lines. */
  stockAdjustment: { limit: 60, windowSeconds: 300 },
  /** Purchase drafts, receipts, supplier payments and returns, per user. */
  purchaseDocuments: { limit: 120, windowSeconds: 300 },
  /** Sales, voids and customer returns, per user. A busy till makes a sale every minute or so. */
  salesDocuments: { limit: 300, windowSeconds: 300 },
  /** Excel exports, per user: a report export reads a lot; 30 in 5 minutes is plenty by hand. */
  reportExport: { limit: 30, windowSeconds: 300 },
  /**
   * Backstop for every state-changing API call (POST/PUT/PATCH/DELETE), per user, applied by
   * withApi. Two writes a second for five minutes is far above anyone working by hand; it stops a
   * runaway script, a stuck client retry loop or a stolen session from flooding the database.
   * The specific limits above are tighter and still apply.
   */
  apiWrites: { limit: 600, windowSeconds: 300 },
} satisfies Record<string, RateLimitRule>;

export async function consumeRateLimit(key: string, rule: RateLimitRule, now = new Date()): Promise<void> {
  const windowMs = rule.windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);

  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO rate_limit_bucket (key, window_start, count)
    VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limit_bucket.count + 1
    RETURNING count`;

  // Opportunistic cleanup of old windows (about 1 in 100 calls); no cron job needed.
  if (Math.random() < 0.01) {
    await prisma.$executeRaw`DELETE FROM rate_limit_bucket WHERE window_start < ${new Date(now.getTime() - 86_400_000)}`;
  }

  if ((rows[0]?.count ?? 0) > rule.limit) {
    const retryAfter = Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000);
    throw new RateLimitError(retryAfter);
  }
}
