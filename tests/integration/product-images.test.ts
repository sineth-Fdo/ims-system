import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { BusinessRuleError, ForbiddenError } from "@/lib/errors";
import { MAX_IMAGES_PER_PRODUCT, MAX_STORED_BYTES } from "@/lib/storage/constants";
import { productInputSchema } from "@/lib/validations/catalog";
import { createProduct } from "@/services/product.service";
import { confirmImageUpload, createImageUploadTarget, deleteProductImage, setImageOrder } from "@/services/product-image.service";
import { confirmLogo, createLogoUploadTarget, getShopLogoPath, logoPath } from "@/services/shop-logo.service";
import { runFileCleanup } from "@/services/file-cleanup.service";
import { RATE_LIMITS } from "@/lib/rate-limit";
import { FakeStorage, FILE_SIGNATURES, newContext, uniq } from "./helpers";

let storage: FakeStorage;
beforeEach(() => {
  storage = new FakeStorage();
});

async function productFor(owner: Awaited<ReturnType<typeof newContext>>) {
  return createProduct(owner, productInputSchema.parse({ name: `Headlamp ${uniq()}`, unit: "pcs", sellingPrice: "100", reorderLevel: "1" }));
}

/** Simulates the browser: ask for URLs, upload both files, confirm. */
async function upload(
  owner: Awaited<ReturnType<typeof newContext>>,
  productId: string,
  opts: { size?: number; type?: string; bytes?: Uint8Array } = {},
) {
  const target = await createImageUploadTarget(owner, productId, "image/webp", storage);
  const [image, thumb] = storage.issued.slice(-2);
  storage.put(image, opts.size, opts.type ?? "image/webp", opts.bytes);
  storage.put(thumb, 5_000, opts.type ?? "image/webp");
  return confirmImageUpload(owner, productId, { imageId: target.imageId, contentType: "image/webp", width: 1200, height: 900, altText: null }, storage);
}

describe("product images", () => {
  it("uses server-chosen paths inside the product's folder and saves the row only after both files exist", async () => {
    const owner = await newContext("owner");
    const product = await productFor(owner);
    const target = await createImageUploadTarget(owner, product.id, "image/webp", storage);
    expect(storage.issued).toEqual([`products/${product.id}/${target.imageId}.webp`, `products/${product.id}/${target.imageId}-thumb.webp`]);

    const confirm = () =>
      confirmImageUpload(owner, product.id, { imageId: target.imageId, contentType: "image/webp", width: 10, height: 10, altText: null }, storage);
    await expect(confirm()).rejects.toMatchObject({ code: "UPLOAD_NOT_FOUND" });
    storage.put(storage.issued[0]);
    storage.put(storage.issued[1]);
    const image = await confirm();
    expect(image.storagePath).toBe(storage.issued[0]);
    await expect(confirm()).rejects.toThrow(); // confirming twice does not create a second row
  });

  it("rejects and deletes files that are too large or of the wrong type", async () => {
    const owner = await newContext("owner");
    const product = await productFor(owner);
    await expect(upload(owner, product.id, { size: MAX_STORED_BYTES + 1 })).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    await expect(upload(owner, product.id, { type: "text/html" })).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    expect(storage.files.size).toBe(0);
    expect(await prisma.productImage.count({ where: { productId: product.id } })).toBe(0);
  });

  it(`allows at most ${MAX_IMAGES_PER_PRODUCT} images, orders them, and deletes rows and files`, async () => {
    const owner = await newContext("owner");
    const product = await productFor(owner);
    const images = [];
    for (let i = 0; i < MAX_IMAGES_PER_PRODUCT; i++) images.push(await upload(owner, product.id));
    await expect(createImageUploadTarget(owner, product.id, "image/webp", storage)).rejects.toMatchObject({ code: "IMAGE_LIMIT" });

    const reversed = images.map((i) => i.id).reverse();
    await setImageOrder(owner, product.id, reversed);
    const first = await prisma.productImage.findFirstOrThrow({ where: { productId: product.id }, orderBy: { sortOrder: "asc" } });
    expect(first.id).toBe(reversed[0]);
    await expect(setImageOrder(owner, product.id, reversed.slice(1))).rejects.toBeInstanceOf(BusinessRuleError);

    await deleteProductImage(owner, product.id, images[0].id, storage);
    expect(storage.removed).toEqual([images[0].storagePath, images[0].thumbPath]);
    expect(await prisma.productImage.count({ where: { productId: product.id } })).toBe(MAX_IMAGES_PER_PRODUCT - 1);
  });

  it("checks the file's real content, not just the declared type", async () => {
    const owner = await newContext("owner");
    const product = await productFor(owner);
    // An HTML page (or a JPEG) uploaded with an image/webp label is rejected and deleted.
    await expect(upload(owner, product.id, { bytes: FILE_SIGNATURES.html })).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    await expect(upload(owner, product.id, { bytes: FILE_SIGNATURES["image/jpeg"] })).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    expect(storage.files.size).toBe(0);
    expect(await prisma.productImage.count({ where: { productId: product.id } })).toBe(0);
  });

  it("limits how many upload URLs one user can request", async () => {
    const owner = await newContext("owner");
    const product = await productFor(owner);
    for (let i = 0; i < RATE_LIMITS.imageUpload.limit; i++) {
      await createImageUploadTarget(owner, product.id, "image/webp", storage);
    }
    await expect(createImageUploadTarget(owner, product.id, "image/webp", storage)).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("a cashier cannot upload images", async () => {
    const owner = await newContext("owner");
    const cashier = await newContext("cashier");
    const product = await productFor(owner);
    await expect(createImageUploadTarget(cashier, product.id, "image/webp", storage)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("shop logo", () => {
  it("replaces the previous logo file after a checked upload", async () => {
    const owner = await newContext("owner");
    const first = await createLogoUploadTarget(owner, "image/webp", storage);
    storage.put(logoPath(first.logoId, "image/webp"));
    await confirmLogo(owner, { logoId: first.logoId, contentType: "image/webp" }, storage);

    const second = await createLogoUploadTarget(owner, "image/jpeg", storage);
    storage.put(logoPath(second.logoId, "image/jpeg"), 10_000, "image/jpeg");
    await confirmLogo(owner, { logoId: second.logoId, contentType: "image/jpeg" }, storage);

    expect(await getShopLogoPath()).toBe(logoPath(second.logoId, "image/jpeg"));
    expect(storage.removed).toEqual([logoPath(first.logoId, "image/webp")]);
  });
});

describe("clean-up of unused files", () => {
  const dayLater = () => new Date(Date.now() + 25 * 60 * 60 * 1000);

  it("deletes uploads that were never confirmed, and keeps confirmed ones", async () => {
    const owner = await newContext("owner");
    const product = await productFor(owner);
    const kept = await upload(owner, product.id); // confirmed
    await createImageUploadTarget(owner, product.id, "image/webp", storage); // abandoned after uploading
    const [abandoned, abandonedThumb] = storage.issued.slice(-2);
    storage.put(abandoned);

    // Not yet due: nothing happens.
    await runFileCleanup(storage);
    expect(storage.files.has(abandoned)).toBe(true);

    await runFileCleanup(storage, dayLater());
    expect(storage.removed).toEqual(expect.arrayContaining([abandoned, abandonedThumb]));
    expect(storage.removed).not.toContain(kept.storagePath);
    expect(storage.files.has(kept.storagePath)).toBe(true);
    expect(await prisma.pendingFileCleanup.count({ where: { path: { in: [abandoned, abandonedThumb, kept.storagePath] } } })).toBe(0);
  });

  it("queues files whose deletion failed and removes them on the next run", async () => {
    const owner = await newContext("owner");
    const product = await productFor(owner);
    const image = await upload(owner, product.id);
    storage.failRemove = true;
    await deleteProductImage(owner, product.id, image.id, storage); // succeeds for the user
    expect(await prisma.productImage.count({ where: { id: image.id } })).toBe(0);
    expect(await prisma.pendingFileCleanup.count({ where: { path: image.storagePath, reason: "DELETE_FAILED" } })).toBe(1);

    await expect(runFileCleanup(storage)).rejects.toThrow(); // storage still down: rows stay
    storage.failRemove = false;
    await runFileCleanup(storage);
    expect(storage.files.has(image.storagePath)).toBe(false);
    expect(await prisma.pendingFileCleanup.count({ where: { path: image.storagePath } })).toBe(0);
  });
});
