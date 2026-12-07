import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError } from "@/lib/errors";
import { requirePermission } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { extensionFor, MAX_STORED_BYTES, type StoredImageType } from "@/lib/storage/constants";
import { SNIFF_BYTES, sniffImageType } from "@/lib/storage/sniff";
import { supabaseStorage, type StorageGateway } from "@/lib/storage/storage-gateway";
import { recordAudit } from "./audit.service";
import { removeFilesQuietly, trackUploads, untrackUploads } from "./file-cleanup.service";

/**
 * The shop logo (receipts, invoices, sidebar). Same upload flow as product images: the server
 * picks the path, the browser uploads to a signed URL, the server checks the file and saves it.
 * Stored under its own settings key, outside the generic settings form, so it can only point
 * at a file that this flow has checked.
 */
const LOGO_KEY = "shop.logo";
const ID_RE = /^[0-9a-f-]{36}$/;

export function logoPath(logoId: string, type: StoredImageType): string {
  if (!ID_RE.test(logoId)) throw new Error("Invalid id");
  return `shop/logo-${logoId}.${extensionFor(type)}`;
}

export async function getShopLogoPath(): Promise<string | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: LOGO_KEY } });
  const value = row?.value as { path?: unknown } | null | undefined;
  return typeof value?.path === "string" ? value.path : null;
}

export async function createLogoUploadTarget(ctx: ServiceContext, contentType: StoredImageType, storage: StorageGateway = supabaseStorage) {
  requirePermission(ctx.user, "settings.manage");
  await consumeRateLimit(`upload:${ctx.user.id}`, RATE_LIMITS.imageUpload);
  const logoId = randomUUID();
  const path = logoPath(logoId, contentType);
  await trackUploads(prisma, [path]);
  const { signedUrl } = await storage.createUploadUrl(path);
  return { logoId, contentType, uploadUrl: signedUrl };
}

export async function confirmLogo(
  ctx: ServiceContext,
  input: { logoId: string; contentType: StoredImageType },
  storage: StorageGateway = supabaseStorage,
) {
  requirePermission(ctx.user, "settings.manage");
  const path = logoPath(input.logoId, input.contentType);
  const file = await storage.info(path);
  if (!file) throw new BusinessRuleError("UPLOAD_NOT_FOUND", "The uploaded logo was not found. Please upload it again.");
  const valid =
    file.contentType === input.contentType &&
    file.size > 0 &&
    file.size <= MAX_STORED_BYTES &&
    sniffImageType(await storage.readStart(path, SNIFF_BYTES)) === input.contentType;
  if (!valid) {
    await removeFilesQuietly(storage, [path]);
    throw new BusinessRuleError("INVALID_IMAGE", "The uploaded file is not a valid image or is too large.");
  }
  const previous = await setLogoPath(ctx, path);
  if (previous && previous !== path) await removeFilesQuietly(storage, [previous]);
  return { path };
}

export async function removeLogo(ctx: ServiceContext, storage: StorageGateway = supabaseStorage) {
  requirePermission(ctx.user, "settings.manage");
  const previous = await setLogoPath(ctx, null);
  if (previous) await removeFilesQuietly(storage, [previous]);
}

async function setLogoPath(ctx: ServiceContext, path: string | null): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.systemSetting.findUnique({ where: { key: LOGO_KEY } });
    const previous = (row?.value as { path?: string | null } | null)?.path ?? null;
    if (path) await untrackUploads(tx, [path]);
    await tx.systemSetting.upsert({
      where: { key: LOGO_KEY },
      create: { key: LOGO_KEY, value: { path }, updatedById: ctx.user.id },
      update: { value: { path }, updatedById: ctx.user.id },
    });
    await recordAudit(tx, ctx, {
      action: "settings.updated",
      entityType: "SystemSetting",
      entityId: LOGO_KEY,
      changes: { path: { from: previous, to: path } },
    });
    return previous;
  });
}
