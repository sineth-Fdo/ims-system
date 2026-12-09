"use client";

import { useEffect } from "react";
import { AlertTriangleIcon, RotateCcwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

/** The digest Next.js attaches to server errors; it matches the `digest` field in the server log. */
export function errorDigest(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "digest" in error && typeof error.digest === "string" ? error.digest : undefined;
}

/**
 * What an error boundary shows. Production never shows the real message of a server error (it may
 * contain internal details); the reference lets the administrator find the full error in the logs.
 */
export function ErrorPanel({ error, retry, title = "Something went wrong loading this page." }: { error: unknown; retry: () => void; title?: string }) {
  const digest = errorDigest(error);
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-12 text-center">
      <AlertTriangleIcon className="mb-3 size-10 text-destructive" aria-hidden />
      <p className="font-medium">{title}</p>
      <p className="mt-1 max-w-md text-sm text-muted-foreground">
        Nothing you saved has been lost. Try again; if it keeps happening, tell the administrator
        {digest ? " and give them this reference:" : "."}
      </p>
      {digest && <code className="mt-2 rounded bg-muted px-2 py-1 font-mono text-xs select-all">{digest}</code>}
      <Button className="mt-4" variant="outline" onClick={() => retry()}>
        <RotateCcwIcon aria-hidden />
        Try again
      </Button>
    </div>
  );
}
