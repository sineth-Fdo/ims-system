import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * One PrismaClient per server process. Each client owns a connection pool, so creating one
 * per request would exhaust database connections. In development, hot reload re-evaluates
 * modules, so the instance is kept on globalThis.
 *
 * DATABASE_URL points at Supabase's transaction pooler in production. A small pool per
 * serverless instance is enough, because the pooler multiplexes connections.
 */
function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const adapter = new PrismaPg({ connectionString, max: Number(process.env.DATABASE_POOL_MAX ?? 5) });
  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

const globalForPrisma = globalThis as unknown as { prisma?: ReturnType<typeof createPrismaClient> };

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export type DbClient = typeof prisma;
/** The client passed into `prisma.$transaction(async (tx) => ...)`. */
export type TxClient = Parameters<Parameters<DbClient["$transaction"]>[0]>[0];
/** Functions that can run either inside or outside a transaction accept this. */
export type Db = DbClient | TxClient;
