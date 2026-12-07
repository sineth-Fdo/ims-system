"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ImageUpIcon, Trash2Icon, WrenchIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, errorMessage } from "@/lib/api/client";
import { checkSourceFile, ImageUploadError, putToSignedUrl, resizeImage } from "@/lib/images/client-upload";
import { ACCEPTED_SOURCE_LABEL, IMAGE_INPUT_ACCEPT, publicImageUrl } from "@/lib/storage/constants";

const LOGO_MAX_DIMENSION = 600;

export function LogoCard({ logoPath, readOnly }: { logoPath: string | null; readOnly: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      checkSourceFile(file);
      const image = await resizeImage(file, LOGO_MAX_DIMENSION);
      const target = await api<{ logoId: string; uploadUrl: string }>("/api/settings/logo", { method: "POST", body: { contentType: image.type } });
      await putToSignedUrl(target.uploadUrl, image.blob, image.type);
      await api("/api/settings/logo", { method: "PUT", body: { logoId: target.logoId, contentType: image.type } });
      toast.success("Logo updated.");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ImageUploadError ? error.message : errorMessage(error));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    try {
      await api("/api/settings/logo", { method: "DELETE" });
      toast.success("Logo removed.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Logo</CardTitle>
        <CardDescription>Shown in the sidebar, and later on receipts and invoices. {ACCEPTED_SOURCE_LABEL}; it is resized automatically and transparency is kept.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-4">
        <div className="flex size-24 items-center justify-center overflow-hidden rounded-lg border bg-white">
          {logoPath ? (
            <Image src={publicImageUrl(logoPath)} alt="Shop logo" width={96} height={96} className="size-full object-contain" />
          ) : (
            <WrenchIcon className="size-8 text-muted-foreground" aria-hidden />
          )}
        </div>
        {!readOnly && (
          <div className="flex gap-2">
            <input
              ref={input}
              type="file"
              accept={IMAGE_INPUT_ACCEPT}
              className="sr-only"
              id="logo-input"
              onChange={(e) => upload(e.target.files?.[0])}
            />
            <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? <Spinner /> : <ImageUpIcon />}
              {logoPath ? "Replace logo" : "Upload logo"}
            </Button>
            {logoPath && (
              <Button variant="ghost" disabled={busy} onClick={() => setRemoving(true)}>
                <Trash2Icon /> Remove
              </Button>
            )}
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove the logo?"
        description="The sidebar will show the default icon."
        confirmLabel="Remove"
        destructive
        onConfirm={remove}
      />
    </Card>
  );
}
