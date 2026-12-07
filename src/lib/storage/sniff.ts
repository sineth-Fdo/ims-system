import type { StoredImageType } from "./constants";

/** Bytes needed to recognise a stored image (the WebP signature ends at byte 12). */
export const SNIFF_BYTES = 16;

/**
 * Identify a stored image from its first bytes ("magic numbers"), not from the type the
 * uploader declared. Only the two formats the app stores are recognised:
 *   * JPEG: FF D8 FF
 *   * WebP: "RIFF" <4-byte size> "WEBP"
 * Anything else (HTML, SVG, scripts, a renamed PDF) returns null.
 */
export function sniffImageType(bytes: Uint8Array): StoredImageType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  return null;
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}
