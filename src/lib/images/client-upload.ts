"use client";

import {
  ACCEPTED_SOURCE_LABEL,
  MAX_SOURCE_BYTES,
  MAX_STORED_BYTES,
  sourceImageType,
  type StoredImageType,
} from "@/lib/storage/constants";

/**
 * Browser-side image handling: shrink before upload (saves storage and bandwidth, and strips
 * camera metadata such as GPS location), then PUT the file to a one-time signed URL.
 */

export type ResizedImage = { blob: Blob; type: StoredImageType; width: number; height: number };

export class ImageUploadError extends Error {}

export function checkSourceFile(file: File) {
  if (!sourceImageType(file.name, file.type)) {
    throw new ImageUploadError(`${file.name}: only ${ACCEPTED_SOURCE_LABEL} images can be uploaded.`);
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new ImageUploadError(`${file.name}: the file is larger than ${MAX_SOURCE_BYTES / 1024 / 1024} MB.`);
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Scale so the longest side is at most `maxDimension` and re-encode as WebP. Browsers that
 * can't encode WebP return PNG from toBlob; those fall back to JPEG.
 * Transparency (PNG/WebP logos) is kept in WebP; JPEG has none, so there it becomes white.
 */
export async function resizeImage(file: Blob, maxDimension: number, preferredType?: StoredImageType): Promise<ResizedImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ImageUploadError("This file could not be read as an image.");
  }
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new ImageUploadError("Your browser could not process the image.");
  const draw = (opaque: boolean) => {
    context.clearRect(0, 0, width, height);
    if (opaque) {
      context.fillStyle = "#ffffff"; // transparent areas become white, not black, in a JPEG
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(bitmap, 0, 0, width, height);
  };

  try {
    for (const type of preferredType ? [preferredType] : (["image/webp", "image/jpeg"] as const)) {
      draw(type === "image/jpeg");
      for (const quality of [0.85, 0.7, 0.5]) {
        const blob = await toBlob(canvas, type, quality);
        if (blob && blob.type === type && blob.size <= MAX_STORED_BYTES) return { blob, type, width, height };
        if (blob && blob.type !== type) break; // encoder not supported: try the next type
      }
    }
  } finally {
    bitmap.close();
  }
  throw new ImageUploadError("The image could not be compressed enough. Try a smaller picture.");
}

/** Upload to a Supabase signed upload URL (it accepts one PUT and cannot overwrite files). */
export async function putToSignedUrl(url: string, blob: Blob, contentType: StoredImageType) {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "PUT",
      body: blob,
      headers: { "content-type": contentType, "x-upsert": "false", "cache-control": "max-age=31536000" },
    });
  } catch {
    throw new ImageUploadError("Could not reach the image storage. Check your connection and try again.");
  }
  if (!response.ok) throw new ImageUploadError(`The image upload failed (${response.status}). Please try again.`);
}
