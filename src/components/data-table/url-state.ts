"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";
import { startNavigationProgress } from "@/components/layout/navigation-progress";

/**
 * List state (search, filters, page) lives in the URL, not in component state, so:
 * links are shareable, the back button works, and Server Components read it directly.
 */
export function useUrlParams() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const setParams = useCallback(
    (updates: Record<string, string | null | undefined>, opts: { resetPage?: boolean } = { resetPage: true }) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === undefined || value === "") next.delete(key);
        else next.set(key, value);
      }
      if (opts.resetPage) next.delete("page");
      const qs = next.toString();
      if (qs !== searchParams.toString()) startNavigationProgress();
      startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
    },
    [router, pathname, searchParams],
  );

  return { searchParams, setParams, isPending };
}
