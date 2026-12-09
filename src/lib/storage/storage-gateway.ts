import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { isUpstreamUnavailable } from "@/lib/supabase/fetch-timeout";
import { AppError } from "@/lib/errors";
import { PUBLIC_BUCKET } from "./constants";

/**
 * The few Supabase Storage operations the app needs, behind an interface so services can be
 * tested with a fake and only this file touches the secret-key client.
 * Every call has a deadline (lib/supabase/fetch-timeout.ts).
 */
export interface StorageGateway {
  /** A one-time URL the browser can PUT one file to (valid for 2 hours, cannot overwrite). */
  createUploadUrl(path: string): Promise<{ signedUrl: string }>;
  /** Size and type of a stored object, or null if it does not exist. */
  info(path: string): Promise<{ size: number; contentType: string | null } | null>;
  /** The first `length` bytes of a stored object (fewer if the file is shorter). */
  readStart(path: string, length: number): Promise<Uint8Array>;
  remove(paths: string[]): Promise<void>;
}

function storageError(action: string, error: unknown): never {
  logger.error("storage.error", { action, error });
  if (isUpstreamUnavailable(error)) {
    throw new AppError(503, "STORAGE_UNAVAILABLE", "Image storage did not respond in time. Please try again in a moment.", {
      retryAfterSeconds: 5,
    });
  }
  throw new AppError(502, "STORAGE_ERROR", `Could not ${action}. Please try again.`);
}

/** Calls storage and turns thrown errors (timeouts, network) into the same AppErrors as returned ones. */
async function call<T>(action: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof AppError) throw error;
    storageError(action, error);
  }
}

const bucket = () => supabaseAdmin().storage.from(PUBLIC_BUCKET);

export const supabaseStorage: StorageGateway = {
  createUploadUrl: (path) =>
    call("prepare the upload", async () => {
      const { data, error } = await bucket().createSignedUploadUrl(path, { upsert: false });
      if (error || !data) storageError("prepare the upload", error ?? new Error("No URL returned"));
      return { signedUrl: data.signedUrl };
    }),

  info: (path) =>
    call("check the uploaded file", async () => {
      // exists() returns false only for "no such object"; other failures (auth, network) throw.
      const { data: exists } = await bucket().exists(path);
      if (!exists) return null;
      const { data, error } = await bucket().info(path);
      if (error || !data) storageError("check the uploaded file", error ?? new Error("No metadata returned"));
      return { size: Number(data.size ?? 0), contentType: data.contentType ?? null };
    }),

  readStart: (path, length) =>
    call("read the uploaded file", async () => {
      // Stream the file and stop after the first chunk(s): never download a whole image to check it.
      const { data, error } = await bucket().download(path, {}, { cache: "no-store" }).asStream();
      if (error || !data) storageError("read the uploaded file", error ?? new Error("No data returned"));
      const reader = data.getReader();
      const out = new Uint8Array(length);
      let filled = 0;
      try {
        while (filled < length) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const take = Math.min(value.length, length - filled);
          out.set(value.subarray(0, take), filled);
          filled += take;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      return out.subarray(0, filled);
    }),

  remove: (paths) =>
    call("delete the file", async () => {
      if (!paths.length) return;
      const { error } = await bucket().remove(paths);
      if (error) storageError("delete the file", error);
    }),
};
