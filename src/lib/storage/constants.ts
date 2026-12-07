/**
 * Image storage rules, shared by the browser (resizing before upload) and the server (checks).
 *
 * Images go to one public Supabase Storage bucket. "Public" means anyone with the URL can view
 * the file (product photos and the shop logo are not secret, and public URLs can be cached).
 * Nobody can write to it except the server, which hands out one-time signed upload URLs.
 */
export const PUBLIC_BUCKET = "public-images";

/** File types a user may pick (.jpg, .jpeg, .png, .webp). They are re-encoded in the browser before upload. */
export const ACCEPTED_SOURCE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type SourceImageType = (typeof ACCEPTED_SOURCE_TYPES)[number];
/** Shown to users wherever an image can be picked. */
export const ACCEPTED_SOURCE_LABEL = "JPG, JPEG, PNG or WebP";
/** For <input accept>: MIME types and extensions, because some file pickers (Windows, Android) only match one of them. */
export const IMAGE_INPUT_ACCEPT = [...ACCEPTED_SOURCE_TYPES, ".jpg", ".jpeg", ".png", ".webp"].join(",");

/** Older or non-standard labels some systems still give these formats. */
const SOURCE_TYPE_ALIASES: Record<string, SourceImageType> = {
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "image/png": "image/png",
  "image/x-png": "image/png",
  "image/webp": "image/webp",
};
const SOURCE_EXTENSIONS: Record<string, SourceImageType> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

/**
 * The format of a picked file, or null when it is not JPG/JPEG/PNG/WebP. Uses the browser's
 * label, and the file extension only when the browser gives none (some systems leave it empty).
 * This is a convenience check: the browser must still decode the picture before upload, and the
 * server checks the bytes of what is stored.
 */
export function sourceImageType(fileName: string, mimeType: string): SourceImageType | null {
  const label = mimeType.trim().toLowerCase();
  if (label) return SOURCE_TYPE_ALIASES[label] ?? null;
  const extension = /\.([a-z0-9]+)$/i.exec(fileName.trim())?.[1]?.toLowerCase();
  return (extension && SOURCE_EXTENSIONS[extension]) || null;
}
/** Largest file a user may pick (before resizing). */
export const MAX_SOURCE_BYTES = 15 * 1024 * 1024;

/** What is actually stored: WebP, or JPEG on browsers that can't encode WebP. */
export const STORED_TYPES = ["image/webp", "image/jpeg"] as const;
export type StoredImageType = (typeof STORED_TYPES)[number];
/** Bucket limit per stored file (also set on the bucket itself). */
export const MAX_STORED_BYTES = 2 * 1024 * 1024;

/** Longest side, in pixels, of the stored image and its thumbnail. */
export const IMAGE_MAX_DIMENSION = 1600;
export const THUMB_MAX_DIMENSION = 320;

export const MAX_IMAGES_PER_PRODUCT = 8;

export function extensionFor(type: StoredImageType): "webp" | "jpg" {
  return type === "image/webp" ? "webp" : "jpg";
}

/** Public URL of a stored object. No request to Supabase is needed to build it. */
export function publicImageUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${base}/storage/v1/object/public/${PUBLIC_BUCKET}/${encoded}`;
}
