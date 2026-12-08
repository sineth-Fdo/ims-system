"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useUrlParams } from "./url-state";

/**
 * "Rows per page": changing it goes back to page 1 (the old page number means other rows now).
 * `keep` are parameters the list's links carry that may not be in the address yet (e.g. the tab a
 * paged table sits on), so the page reopens exactly where it was.
 */
export function PageSizeSelect({ pageSize, options, keep = {} }: { pageSize: number; options: number[]; keep?: Record<string, string> }) {
  const { setParams } = useUrlParams();
  const sizes = [...new Set([...options, pageSize])].sort((a, b) => a - b);
  return (
    <label className="flex items-center gap-2 whitespace-nowrap">
      <span>Rows per page</span>
      <Select value={String(pageSize)} onValueChange={(v) => setParams({ ...keep, pageSize: v })}>
        <SelectTrigger size="sm" className="w-20" aria-label="Rows per page">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sizes.map((s) => (
            <SelectItem key={s} value={String(s)}>
              {s}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}
