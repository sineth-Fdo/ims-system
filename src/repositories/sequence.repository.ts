import "server-only";
import type { Db } from "@/lib/prisma";

/**
 * Atomically take the next value of a document sequence.
 *
 * One statement, INSERT ... ON CONFLICT DO UPDATE ... RETURNING:
 *   * first use of a (key, period) creates the row and returns 1
 *   * concurrent callers serialize on the row lock, so no two get the same value
 *   * run inside the business transaction, a rolled-back document also rolls back its number,
 *     so there are no gaps from failed sales
 */
export async function takeNextSequenceValue(db: Db, key: string, period: string): Promise<number> {
  const rows = await db.$queryRaw<{ value: number }[]>`
    INSERT INTO document_sequence (key, period, next_value, updated_at)
    VALUES (${key}, ${period}, 2, now())
    ON CONFLICT (key, period)
    DO UPDATE SET next_value = document_sequence.next_value + 1, updated_at = now()
    RETURNING next_value - 1 AS value`;
  const value = rows[0]?.value;
  if (typeof value !== "number") throw new Error(`Sequence allocation failed for ${key}/${period}`);
  return value;
}
