import { Loader2Icon } from "lucide-react";

/** Suspense boundary for the session read on print pages: an animated "preparing" state. */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground print:hidden">
      <Loader2Icon className="size-8 animate-spin text-sidebar-primary motion-reduce:animate-none" aria-hidden />
      <p>Preparing the document…</p>
    </div>
  );
}
