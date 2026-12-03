"use client";

import { useEffect } from "react";
import { AlertTriangleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Catches unexpected rendering errors in dashboard pages without taking down the whole app. */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-12 text-center">
      <AlertTriangleIcon className="mb-3 size-10 text-destructive" aria-hidden />
      <p className="font-medium">Something went wrong loading this page.</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Try again. If it keeps happening, tell the administrator{error.digest ? ` (reference ${error.digest})` : ""}.
      </p>
      <Button className="mt-4" variant="outline" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
