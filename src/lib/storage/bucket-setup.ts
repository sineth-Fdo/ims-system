/**
 * Creates (or corrects) the public image bucket. Idempotent; run by `npm run db:seed`.
 * Not "server-only" because the seed runs under plain Node. It needs the secret-key client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_STORED_BYTES, PUBLIC_BUCKET, STORED_TYPES } from "./constants";

export async function ensurePublicBucket(admin: SupabaseClient): Promise<"created" | "updated"> {
  const options = { public: true, fileSizeLimit: MAX_STORED_BYTES, allowedMimeTypes: [...STORED_TYPES] };
  const { data: existing } = await admin.storage.getBucket(PUBLIC_BUCKET);
  if (existing) {
    const { error } = await admin.storage.updateBucket(PUBLIC_BUCKET, options);
    if (error) throw error;
    return "updated";
  }
  const { error } = await admin.storage.createBucket(PUBLIC_BUCKET, options);
  if (error) throw error;
  return "created";
}
