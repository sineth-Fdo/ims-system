import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError, ConflictError, NotFoundError } from "@/lib/errors";
import { requirePermission } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { extensionFor, MAX_IMAGES_PER_PRODUCT, MAX_STORED_BYTES, type StoredImageType } from "@/lib/storage/constants";
import { SNIFF_BYTES, sniffImageType } from "@/lib/storage/sniff";
import { supabaseStorage, type StorageGateway } from "@/lib/storage/storage-gateway";
import type { ImageConfirmInput } from "@/lib/validations/catalog";
import { recordAudit } from "./audit.service";
import { removeFilesQuietly, trackUploads, untrackUploads } from "./file-cleanup.service";
import { loadEditableProduct } from "./product.service";

/**
 * Product images (docs/ARCHITECTURE.md §8). Upload in three steps:
 *   1. The browser asks for upload URLs. The server picks the file names (never the client)
 *      and returns one-time signed URLs for the image and its thumbnail.
 *   2. The browser resizes the image and uploads both files straight to Supabase Storage,
 *      which avoids Vercel's request size limit.
 *   3. The browser confirms. The server derives the paths again from the ids, checks that
 *      both files exist with the expected type and size, reads their first bytes to confirm
 *      they really are WebP/JPEG images (not just labelled as one), and only then saves the row.
 * Upload URLs are rate-limited per user, and every issued path is tracked until confirmed, so
 * abandoned uploads are deleted by the clean-up job (file-cleanup.service.ts).
 * The first image (lowest sortOrder) is the product's main image.
 */

const ID_RE = /^[0-9a-f-]{36}$/;

export function imagePaths(productId: string, imageId: string, type: StoredImageType) {
  if (!ID_RE.test(productId) || !ID_RE.test(imageId)) throw new Error("Invalid id");
  const ext = extensionFor(type);
  return {
    storagePath: `products/${productId}/${imageId}.${ext}`,
    thumbPath: `products/${productId}/${imageId}-thumb.${ext}`,
  };
}

async function assertRoomForImage(productId: string) {
  const count = await prisma.productImage.count({ where: { productId } });
  if (count >= MAX_IMAGES_PER_PRODUCT) {
    throw new BusinessRuleError("IMAGE_LIMIT", `A product can have at most ${MAX_IMAGES_PER_PRODUCT} images. Delete one first.`);
  }
}

export async function createImageUploadTarget(
  ctx: ServiceContext,
  productId: string,
  contentType: StoredImageType,
  storage: StorageGateway = supabaseStorage,
) {
  requirePermission(ctx.user, "products.manage");
  await consumeRateLimit(`upload:${ctx.user.id}`, RATE_LIMITS.imageUpload);
  await loadEditableProduct(prisma, productId);
  await assertRoomForImage(productId);
  const imageId = randomUUID();
  const paths = imagePaths(productId, imageId, contentType);
  await trackUploads(prisma, [paths.storagePath, paths.thumbPath]);
  const [image, thumb] = await Promise.all([storage.createUploadUrl(paths.storagePath), storage.createUploadUrl(paths.thumbPath)]);
  return { imageId, contentType, imageUploadUrl: image.signedUrl, thumbUploadUrl: thumb.signedUrl };
}

export async function confirmImageUpload(
  ctx: ServiceContext,
  productId: string,
  input: ImageConfirmInput,
  storage: StorageGateway = supabaseStorage,
) {
  requirePermission(ctx.user, "products.manage");
  const paths = imagePaths(productId, input.imageId, input.contentType);
  const [image, thumb] = await Promise.all([storage.info(paths.storagePath), storage.info(paths.thumbPath)]);
  if (!image || !thumb) {
    throw new BusinessRuleError("UPLOAD_NOT_FOUND", "The uploaded image was not found. Please upload it again.");
  }
  const valid =
    [image, thumb].every((f) => f.contentType === input.contentType && f.size > 0 && f.size <= MAX_STORED_BYTES) &&
    (await Promise.all([paths.storagePath, paths.thumbPath].map((p) => storage.readStart(p, SNIFF_BYTES)))).every(
      (bytes) => sniffImageType(bytes) === input.contentType,
    );
  if (!valid) {
    await removeFilesQuietly(storage, [paths.storagePath, paths.thumbPath]);
    throw new BusinessRuleError("INVALID_IMAGE", "The uploaded file is not a valid image or is too large.");
  }

  return prisma.$transaction(async (tx) => {
    // Lock the product row so two uploads can't both pass the image-count check.
    await tx.$queryRaw`SELECT id FROM product WHERE id = ${productId}::uuid FOR UPDATE`;
    await loadEditableProduct(tx, productId);
    const existing = await tx.productImage.findMany({ where: { productId }, select: { storagePath: true, sortOrder: true } });
    if (existing.some((e) => e.storagePath === paths.storagePath)) throw new ConflictError("This image was already saved.");
    if (existing.length >= MAX_IMAGES_PER_PRODUCT) {
      throw new BusinessRuleError("IMAGE_LIMIT", `A product can have at most ${MAX_IMAGES_PER_PRODUCT} images.`);
    }
    const created = await tx.productImage.create({
      data: {
        id: input.imageId,
        productId,
        ...paths,
        mimeType: input.contentType,
        sizeBytes: image.size,
        width: input.width,
        height: input.height,
        altText: input.altText,
        sortOrder: existing.reduce((max, e) => Math.max(max, e.sortOrder + 1), 0),
        uploadedById: ctx.user.id,
      },
    });
    await untrackUploads(tx, [paths.storagePath, paths.thumbPath]);
    await recordAudit(tx, ctx, {
      action: "product.image_added",
      entityType: "Product",
      entityId: productId,
      changes: { imageId: created.id, sizeBytes: created.sizeBytes },
    });
    return created;
  });
}

/** Set the display order; the first id becomes the main image. Must list every image of the product. */
export async function setImageOrder(ctx: ServiceContext, productId: string, imageIds: string[]) {
  requirePermission(ctx.user, "products.manage");
  await prisma.$transaction(async (tx) => {
    await loadEditableProduct(tx, productId);
    const current = await tx.productImage.findMany({ where: { productId }, select: { id: true } });
    const known = new Set(current.map((c) => c.id));
    if (imageIds.length !== known.size || new Set(imageIds).size !== imageIds.length || imageIds.some((id) => !known.has(id))) {
      throw new BusinessRuleError("IMAGE_ORDER", "The image list is out of date. Refresh the page and try again.");
    }
    for (const [index, id] of imageIds.entries()) {
      await tx.productImage.update({ where: { id }, data: { sortOrder: index } });
    }
    await recordAudit(tx, ctx, { action: "product.images_reordered", entityType: "Product", entityId: productId, changes: { imageIds } });
  });
}

export async function deleteProductImage(
  ctx: ServiceContext,
  productId: string,
  imageId: string,
  storage: StorageGateway = supabaseStorage,
) {
  requirePermission(ctx.user, "products.manage");
  const removed = await prisma.$transaction(async (tx) => {
    await loadEditableProduct(tx, productId);
    const image = await tx.productImage.findFirst({ where: { id: imageId, productId } });
    if (!image) throw new NotFoundError("Image");
    await tx.productImage.delete({ where: { id: image.id } });
    await recordAudit(tx, ctx, { action: "product.image_removed", entityType: "Product", entityId: productId, changes: { imageId } });
    return image;
  });
  // Files are deleted only after the row is gone, so a failure never leaves a row pointing at nothing.
  await removeFilesQuietly(storage, [removed.storagePath, removed.thumbPath]);
}
