import "server-only";
import { prisma, type Db } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { supabaseStorage, type StorageGateway } from "@/lib/storage/storage-gateway";
import { getShopLogoPath } from "./shop-logo.service";

/**
 * Keeps the image bucket free of files nothing uses (docs/ARCHITECTURE.md §8).
 *
 * Files can become unused in two ways:
 *   1. An upload URL was handed out but the upload was never confirmed (tab closed, error).
 *      Every path gets a row here *before* its URL is issued; confirming removes the row.
 *   2. A file's record was deleted but deleting the file itself failed.
 * A daily job (api/cron/file-cleanup) deletes each listed file once it is due, unless a record
 * uses it, so a file is never deleted while something points at it.
 */
const UNCONFIRMED_GRACE_MS = 24 * 60 * 60 * 1000; // signed upload URLs expire after 2 hours

export async function trackUploads(db: Db, paths: string[], now = new Date()): Promise<void> {
  await db.pendingFileCleanup.createMany({
    data: paths.map((path) => ({ path, reason: "UNCONFIRMED_UPLOAD" as const, dueAt: new Date(now.getTime() + UNCONFIRMED_GRACE_MS) })),
    skipDuplicates: true,
  });
}

/** Call in the transaction that saves the record using these files. */
export async function untrackUploads(db: Db, paths: string[]): Promise<void> {
  await db.pendingFileCleanup.deleteMany({ where: { path: { in: paths } } });
}

/**
 * Delete files after the database change has committed. If storage fails, the paths are queued
 * for the clean-up job: the request still succeeds, and the record is never left pointing at nothing.
 */
export async function removeFilesQuietly(storage: StorageGateway, paths: string[]): Promise<void> {
  if (!paths.length) return;
  try {
    await storage.remove(paths);
  } catch (error) {
    logger.error("storage.delete_failed", { paths, note: "queued for the clean-up job", error });
    await prisma.pendingFileCleanup
      .createMany({ data: paths.map((path) => ({ path, reason: "DELETE_FAILED" as const, dueAt: new Date() })), skipDuplicates: true })
      .catch((queueError) => logger.error("storage.cleanup_queue_failed", { paths, error: queueError }));
  }
}

/** Paths that records currently use; these are never deleted. */
async function pathsInUse(paths: string[]): Promise<Set<string>> {
  const [images, logo] = await Promise.all([
    prisma.productImage.findMany({
      where: { OR: [{ storagePath: { in: paths } }, { thumbPath: { in: paths } }] },
      select: { storagePath: true, thumbPath: true },
    }),
    getShopLogoPath(),
  ]);
  const used = new Set(images.flatMap((i) => [i.storagePath, i.thumbPath]));
  if (logo) used.add(logo);
  return used;
}

export type FileCleanupResult = { checked: number; deleted: number; inUse: number; remaining: boolean };

/** One run of the clean-up job. Processes up to `batchSize` due files; safe to run again at any time. */
export async function runFileCleanup(storage: StorageGateway = supabaseStorage, now = new Date(), batchSize = 500): Promise<FileCleanupResult> {
  const due = await prisma.pendingFileCleanup.findMany({ where: { dueAt: { lte: now } }, orderBy: { dueAt: "asc" }, take: batchSize });
  if (!due.length) return { checked: 0, deleted: 0, inUse: 0, remaining: false };

  const paths = due.map((d) => d.path);
  const used = await pathsInUse(paths);
  const unused = paths.filter((p) => !used.has(p));
  // Deleting a file that was never uploaded is not an error, so expired, unused URLs are handled too.
  // If storage fails, this throws and the rows stay for the next run.
  for (let i = 0; i < unused.length; i += 100) await storage.remove(unused.slice(i, i + 100));
  await prisma.pendingFileCleanup.deleteMany({ where: { path: { in: paths } } });
  return { checked: paths.length, deleted: unused.length, inUse: paths.length - unused.length, remaining: due.length === batchSize };
}
