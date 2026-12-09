"use client";

import { ErrorPanel } from "@/components/shared/error-panel";

/** Catches unexpected errors in pages outside the dashboard (sign-in, printouts). */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg items-center p-6">
      <div className="w-full">
        <ErrorPanel error={error} retry={retry} />
      </div>
    </main>
  );
}
