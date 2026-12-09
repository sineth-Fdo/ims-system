import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { withDbRetry } from "@/lib/db-errors";
import { logger } from "@/lib/logger";

/**
 * One PrismaClient per server process. Each client owns a connection pool, so creating one
 * per request would exhaust database connections. In development, hot reload re-evaluates
 * modules, so the instance is kept on globalThis.
 *
 * Connection budget (Supabase + Vercel):
 *   * DATABASE_URL must be Supabase's transaction pooler (port 6543) in production. Every
 *     serverless instance opens its own pool; the pooler multiplexes them onto a few real
 *     Postgres connections. A direct URL (5432) runs out of connections under load.
 *   * Each instance needs only a small pool: default 2 on Vercel, 5 elsewhere
 *     (DATABASE_POOL_MAX overrides).
 *   * Waiting for a free connection gives up after 10 s, and the request answers 503.
 */
const READ_OPERATIONS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);

function poolSize(): number {
  const configured = Number(process.env.DATABASE_POOL_MAX);
  if (Number.isInteger(configured) && configured > 0) return configured;
  return process.env.VERCEL ? 2 : 5;
}

/** Warn once at start-up when production is pointed at a direct connection instead of the pooler. */
function checkConnectionString(connectionString: string) {
  if (process.env.NODE_ENV !== "production") return;
  try {
    const url = new URL(connectionString);
    const isSupabase = url.hostname.endsWith(".supabase.com") || url.hostname.endsWith(".supabase.co");
    if (isSupabase && url.port !== "6543") {
      logger.warn("db.not_using_pooler", {
        note:
          "DATABASE_URL does not use Supabase's transaction pooler (port 6543). " +
          "Serverless instances may run out of database connections under load. See docs/DEPLOYMENT.md.",
      });
    }
  } catch {
    // An unparsable URL fails loudly on the first query.
  }
}

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  checkConnectionString(connectionString);
  const adapter = new PrismaPg({ connectionString, max: poolSize(), connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000 });
  const base = new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
  // Reads are retried (twice, ~100 ms and ~250 ms later) when the database is briefly
  // unreachable or the pool is full. Writes are never retried here: a write that may have
  // reached the database must not run twice. Whole transactions use withDbRetry instead.
  return base.$extends({
    name: "retry-reads",
    query: {
      $allModels: {
        async $allOperations({ operation, args, query }) {
          if (!READ_OPERATIONS.has(operation)) return query(args);
          return withDbRetry(() => query(args), { retryOn: ["unavailable"] });
        },
      },
    },
  });
}

type Client = ReturnType<typeof createPrismaClient>;
const globalForPrisma = globalThis as unknown as { prisma?: Client };

function getClient(): Client {
  globalForPrisma.prisma ??= createPrismaClient();
  return globalForPrisma.prisma;
}

/**
 * The client is created on first use, not when this module is imported. `next build` imports
 * every route while collecting page data; creating the client there would make the build need
 * DATABASE_URL (and fail on Vercel or CI without it). No connection is opened until a query runs.
 */
export const prisma = new Proxy({} as Client, {
  get(_target, property) {
    const client = getClient();
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

export type DbClient = typeof prisma;
/** The client passed into `prisma.$transaction(async (tx) => ...)`. */
export type TxClient = Parameters<Parameters<DbClient["$transaction"]>[0]>[0];
/** Functions that can run either inside or outside a transaction accept this. */
export type Db = DbClient | TxClient;
