"use client";

import { useLinkStatus } from "next/link";
import { Loader2Icon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A small spinner inside a <Link> that shows while that link's page is loading (before the URL
 * changes). Without `idle` it always takes its space and only fades in, so the link never shifts;
 * with `idle` (an icon such as a chevron) the icon turns into the spinner while loading.
 * Must be rendered inside a next/link <Link>.
 */
export function LinkPending({ className, idle }: { className?: string; idle?: React.ReactNode }) {
  const { pending } = useLinkStatus();
  if (idle !== undefined && !pending) return idle;
  return (
    <Loader2Icon
      aria-hidden
      className={cn("size-3.5 shrink-0 transition-opacity", pending ? "animate-spin opacity-100 motion-reduce:animate-none" : "opacity-0", className)}
    />
  );
}
