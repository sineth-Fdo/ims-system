"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon, ArrowRightIcon, ImagePlusIcon, StarIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, errorMessage } from "@/lib/api/client";
import { checkSourceFile, ImageUploadError, putToSignedUrl, resizeImage } from "@/lib/images/client-upload";
import { ACCEPTED_SOURCE_LABEL, IMAGE_INPUT_ACCEPT, IMAGE_MAX_DIMENSION, MAX_IMAGES_PER_PRODUCT, publicImageUrl, THUMB_MAX_DIMENSION } from "@/lib/storage/constants";

export type ImageView = { id: string; storagePath: string; thumbPath: string; altText: string | null; width: number | null; height: number | null };

type UploadTarget = { imageId: string; contentType: "image/webp" | "image/jpeg"; imageUploadUrl: string; thumbUploadUrl: string };

/** Upload one file: resize in the browser, ask for URLs, upload image + thumbnail, confirm. */
async function uploadOne(productId: string, file: File) {
  checkSourceFile(file);
  const image = await resizeImage(file, IMAGE_MAX_DIMENSION);
  const thumb = await resizeImage(image.blob, THUMB_MAX_DIMENSION, image.type);
  const target = await api<UploadTarget>(`/api/products/${productId}/images/upload-url`, { method: "POST", body: { contentType: image.type } });
  await Promise.all([putToSignedUrl(target.imageUploadUrl, image.blob, image.type), putToSignedUrl(target.thumbUploadUrl, thumb.blob, thumb.type)]);
  await api(`/api/products/${productId}/images`, {
    method: "POST",
    body: { imageId: target.imageId, contentType: image.type, width: image.width, height: image.height, altText: null },
  });
}

export function ImagesPanel({ productId, productName, images, canManage }: { productId: string; productName: string; images: ImageView[]; canManage: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ImageView | null>(null);
  const room = MAX_IMAGES_PER_PRODUCT - images.length;

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files).slice(0, room);
    if (files.length > room) toast.warning(`Only ${room} more image(s) can be added (limit ${MAX_IMAGES_PER_PRODUCT}).`);
    let done = 0;
    for (const file of list) {
      setBusy(`Uploading ${done + 1} of ${list.length}…`);
      try {
        await uploadOne(productId, file);
        done++;
      } catch (error) {
        toast.error(error instanceof ImageUploadError ? error.message : errorMessage(error));
      }
    }
    setBusy(null);
    if (input.current) input.current.value = "";
    if (done) {
      toast.success(`${done} image(s) added.`);
      router.refresh();
    }
  }

  async function saveOrder(ids: string[]) {
    setBusy("Saving order…");
    try {
      await api(`/api/products/${productId}/images/order`, { method: "PUT", body: { imageIds: ids } });
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  function move(index: number, to: number) {
    const ids = images.map((i) => i.id);
    const [id] = ids.splice(index, 1);
    ids.splice(to, 0, id);
    return saveOrder(ids);
  }

  async function remove() {
    if (!deleting) return;
    try {
      await api(`/api/products/${productId}/images/${deleting.id}`, { method: "DELETE" });
      toast.success("Image deleted.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  }

  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            accept={IMAGE_INPUT_ACCEPT}
            multiple
            className="sr-only"
            id="product-image-input"
            onChange={(e) => onFiles(e.target.files)}
          />
          <Button onClick={() => input.current?.click()} disabled={!!busy || room <= 0}>
            {busy ? <Spinner /> : <ImagePlusIcon />}
            {busy ?? "Add images"}
          </Button>
          <p className="text-sm text-muted-foreground">
            {ACCEPTED_SOURCE_LABEL}. Images are resized before upload. {images.length}/{MAX_IMAGES_PER_PRODUCT} used.
          </p>
        </div>
      )}
      {images.length === 0 ? (
        <p className="text-sm text-muted-foreground">No images yet.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {images.map((img, index) => (
            <li key={img.id} className="overflow-hidden rounded-lg border">
              <a href={publicImageUrl(img.storagePath)} target="_blank" rel="noreferrer" className="block aspect-square bg-muted">
                <Image
                  src={publicImageUrl(img.thumbPath)}
                  alt={img.altText ?? `${productName}, image ${index + 1}`}
                  width={THUMB_MAX_DIMENSION}
                  height={THUMB_MAX_DIMENSION}
                  className="size-full object-contain"
                />
              </a>
              <div className="flex items-center justify-between gap-1 p-2">
                {index === 0 ? <Badge>Main image</Badge> : <span />}
                {canManage && (
                  <div className="flex gap-1">
                    {index > 0 && (
                      <Button variant="ghost" size="icon-sm" disabled={!!busy} aria-label="Make main image" title="Make main image" onClick={() => move(index, 0)}>
                        <StarIcon />
                      </Button>
                    )}
                    <Button variant="ghost" size="icon-sm" disabled={!!busy || index === 0} aria-label="Move left" onClick={() => move(index, index - 1)}>
                      <ArrowLeftIcon />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={!!busy || index === images.length - 1}
                      aria-label="Move right"
                      onClick={() => move(index, index + 1)}
                    >
                      <ArrowRightIcon />
                    </Button>
                    <Button variant="ghost" size="icon-sm" disabled={!!busy} aria-label="Delete image" onClick={() => setDeleting(img)}>
                      <Trash2Icon />
                    </Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this image?"
        description="The image file is removed from storage. This can't be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
      />
    </div>
  );
}
