import { Prisma } from "@/generated/prisma/client";

/**
 * Sorts database failures into the few cases the app handles differently. Prisma 7 with the pg
 * driver adapter reports them in three shapes (verified against Postgres 17):
 *   * model queries: PrismaClientKnownRequestError with a P1xxx/P2xxx code
 *   * raw queries:   P2010, with the driver's reason in meta.driverAdapterError.cause
 *   * a full pool:   a plain Error from node-postgres ("timeout exceeded when trying to connect")
 */
export type DbFailure =
  /** Database unreachable, overloaded or too slow. Nothing was written; trying again later is safe. */
  | "unavailable"
  /** Deadlock or serialization failure. The whole transaction was rolled back and can be re-run. */
  | "write_conflict"
  /** The CHECK (quantity >= 0) on inventory_level fired: the last line of defence against negative stock. */
  | "negative_stock";

type AdapterCause = { kind?: string; code?: string; originalCode?: string; message?: string; originalMessage?: string };

function adapterCause(error: Prisma.PrismaClientKnownRequestError): AdapterCause | undefined {
  return (error.meta as { driverAdapterError?: { cause?: AdapterCause } } | undefined)?.driverAdapterError?.cause;
}

const UNAVAILABLE_PRISMA_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);
const UNAVAILABLE_KINDS = new Set(["DatabaseNotReachable", "ConnectionClosed", "SocketTimeout", "TooManyConnections", "TlsConnectionError"]);
/** Postgres SQLSTATEs: connection exceptions (08xxx), too many connections, server shutting down, statement timeout. */
const UNAVAILABLE_SQLSTATE = /^(08...|53300|57P01|57P02|57P03|57014)$/;
const POOL_ERROR = /timeout exceeded when trying to connect|Connection terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT/i;

export const NEGATIVE_STOCK_CONSTRAINT = "inventory_level_quantity_non_negative";

export function classifyDbError(error: unknown): DbFailure | null {
  if (error instanceof Prisma.PrismaClientInitializationError) return "unavailable";
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (UNAVAILABLE_PRISMA_CODES.has(error.code)) return "unavailable";
    // P2028 "Unable to start a transaction in the given time": every connection was busy.
    if (error.code === "P2028" && /unable to start a transaction/i.test(error.message)) return "unavailable";
    if (error.code === "P2034") return "write_conflict";
    const cause = adapterCause(error);
    if (cause?.kind === "TransactionWriteConflict") return "write_conflict";
    if (cause?.kind && UNAVAILABLE_KINDS.has(cause.kind)) return "unavailable";
    const sqlState = cause?.originalCode ?? cause?.code;
    if (sqlState && UNAVAILABLE_SQLSTATE.test(sqlState)) return "unavailable";
    if (sqlState === "23514" && `${cause?.originalMessage ?? cause?.message ?? ""}`.includes(NEGATIVE_STOCK_CONSTRAINT)) return "negative_stock";
    return null;
  }
  if (error instanceof Error && !(error instanceof Prisma.PrismaClientValidationError) && POOL_ERROR.test(error.message)) {
    return "unavailable";
  }
  return null;
}

/**
 * Re-run `fn` when it failed in a way that is safe to repeat. Use it only for work that is
 * all-or-nothing (a whole transaction) or read-only, never around a call with side effects
 * outside the database. A short, growing pause lets the competing transaction finish.
 */
export async function withDbRetry<T>(
  fn: () => Promise<T>,
  { retryOn = ["unavailable", "write_conflict"] as DbFailure[], attempts = 3, baseDelayMs = 100 } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const kind = classifyDbError(error);
      if (attempt >= attempts || !kind || !retryOn.includes(kind)) throw error;
      const delay = baseDelayMs * 2 ** (attempt - 1) + Math.floor(Math.random() * baseDelayMs);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
