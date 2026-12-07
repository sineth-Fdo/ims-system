import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Server-rendered pagination using plain links, so it works before JavaScript loads.
 * `params` are the current search params, which are preserved across pages.
 */
export function TablePagination({
  basePath,
  params,
  page,
  pageSize,
  total,
}: {
  basePath: string;
  params: Record<string, string | string[] | undefined>;
  page: number;
  pageSize: number;
  total: number;
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  const href = (p: number) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (typeof v === "string" && k !== "page") qs.set(k, v);
    if (p > 1) qs.set("page", String(p));
    const s = qs.toString();
    return s ? `${basePath}?${s}` : basePath;
  };

  return (
    <div className="mt-4 flex flex-col items-center justify-between gap-2 text-sm text-muted-foreground sm:flex-row">
      <p>
        Showing {from}–{to} of {total}
      </p>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" asChild={page > 1} disabled={page <= 1}>
          {page > 1 ? (
            <Link href={href(page - 1)} aria-label="Previous page">
              <ChevronLeftIcon /> Previous
            </Link>
          ) : (
            <span className="inline-flex items-center gap-1">
              <ChevronLeftIcon /> Previous
            </span>
          )}
        </Button>
        <span>
          Page {Math.min(page, pageCount)} of {pageCount}
        </span>
        <Button variant="outline" size="sm" asChild={page < pageCount} disabled={page >= pageCount}>
          {page < pageCount ? (
            <Link href={href(page + 1)} aria-label="Next page">
              Next <ChevronRightIcon />
            </Link>
          ) : (
            <span className="inline-flex items-center gap-1">
              Next <ChevronRightIcon />
            </span>
          )}
        </Button>
      </div>
    </div>
  );
}
