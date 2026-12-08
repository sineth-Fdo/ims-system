"use client";

import { useState } from "react";
import { FileSpreadsheetIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

/** "attachment; filename="a.xlsx"; filename*=UTF-8''a.xlsx" → "a.xlsx". */
function fileNameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // fall through to the plain name
    }
  }
  return /filename="([^"]+)"/i.exec(disposition)?.[1] ?? null;
}

/**
 * Downloads the report as an Excel file. A plain download link gives no sign that anything is
 * happening while a large report is built, and saves the server's error as a broken file when
 * something goes wrong (rate limit, expired session). This shows "Exporting…" until the file is
 * ready, ignores repeat clicks meanwhile, and explains a failure in a toast instead.
 */
export function ExportButton({ href }: { href: string }) {
  const [pending, setPending] = useState(false);

  async function exportFile() {
    if (pending) return;
    setPending(true);
    try {
      let response: Response;
      try {
        response = await fetch(href, { credentials: "same-origin" });
      } catch {
        throw new Error("Could not reach the server. Check your connection and try again.");
      }
      if (response.status === 401) {
        // Session expired: a full page load (not client navigation) deliberately discards all client state.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `The export failed (${response.status}). Please try again.`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileNameFrom(response.headers.get("content-disposition")) ?? "report.xlsx";
      document.body.append(link);
      link.click();
      link.remove();
      // Give the browser time to start the download before releasing the file.
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      toast.success("Excel file downloaded.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The export failed. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Button variant="outline" onClick={exportFile} disabled={pending} aria-busy={pending}>
      {pending ? <Spinner /> : <FileSpreadsheetIcon />}
      {pending ? "Exporting…" : "Export to Excel"}
    </Button>
  );
}
