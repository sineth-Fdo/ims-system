import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon, ChevronsLeftIcon, ChevronsRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LinkPending } from "@/components/shared/link-pending";
import { pageCount as countPages, pageHref, pageWindow, type PageParams } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { PageSizeSelect } from "./page-size-select";

/** Rows-per-page choices for lists (their query schemas allow 5–100). */
export const LIST_PAGE_SIZES = [10, 20, 50, 100];

/**
 * Server-rendered pagination using plain links, so it works before JavaScript loads.
 * `params` are the current search params, which are preserved across pages.
 *
 * Shows "Showing 21–40 of 312", first / previous / numbered / next / last page links (numbers
 * from the small breakpoint up) and a rows-per-page choice. The controls are always there (the
 * buttons disabled while everything fits on one page), so the table always looks and works the
 * same and a smaller page size can be picked at any time.
 */
export function TablePagination({
  basePath,
  params,
  page,
  pageSize,
  total,
  pageSizes = LIST_PAGE_SIZES,
}: {
  basePath: string;
  params: PageParams;
  page: number;
  pageSize: number;
  total: number;
  pageSizes?: number[];
}) {
  if (total === 0) return null;
  const count = countPages(total, pageSize);
  // Never describe a page that doesn't exist (pages redirect there, but stay correct regardless).
  const current = Math.min(Math.max(1, page), count);
  const from = (current - 1) * pageSize + 1;
  const to = Math.min(current * pageSize, total);
  const href = (p: number) => pageHref(basePath, params, p);
  const keep = Object.fromEntries(Object.entries(params).filter((e): e is [string, string] => typeof e[1] === "string" && e[0] !== "page" && e[0] !== "pageSize"));

  return (
    <div className="mt-4 flex flex-col items-center justify-between gap-3 text-sm text-muted-foreground md:flex-row">
      <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
        <p aria-live="polite">
          Showing <span className="font-medium text-foreground tabular-nums">{from.toLocaleString("en-US")}</span>–
          <span className="font-medium text-foreground tabular-nums">{to.toLocaleString("en-US")}</span> of{" "}
          <span className="font-medium text-foreground tabular-nums">{total.toLocaleString("en-US")}</span>
        </p>
        <PageSizeSelect pageSize={pageSize} options={pageSizes} keep={keep} />
      </div>
      <nav aria-label="Pagination" className="flex items-center gap-1">
        <PageLink href={href(1)} disabled={current <= 1} label="First page" icon={<ChevronsLeftIcon />} className="hidden sm:inline-flex" />
        <PageLink href={href(current - 1)} disabled={current <= 1} label="Previous page" icon={<ChevronLeftIcon />} text="Previous" />
        <span className="px-2 sm:hidden">
          Page {current} of {count}
        </span>
        <ol className="hidden items-center gap-1 sm:flex">
          {pageWindow(current, count).map((p, i) =>
            p === null ? (
              <li key={`gap-${i}`} aria-hidden className="w-7 text-center">
                …
              </li>
            ) : (
              <li key={p}>
                {p === current ? (
                  <Button variant="default" size="icon-sm" aria-current="page" aria-label={`Page ${p}, current page`} className="tabular-nums" asChild>
                    <span>{p}</span>
                  </Button>
                ) : (
                  <Button variant="ghost" size="icon-sm" className="relative tabular-nums" asChild>
                    <Link href={href(p)} aria-label={`Page ${p}`}>
                      {p}
                      <LinkPending className="absolute -top-1 -right-1 size-3" />
                    </Link>
                  </Button>
                )}
              </li>
            ),
          )}
        </ol>
        <PageLink href={href(current + 1)} disabled={current >= count} label="Next page" icon={<ChevronRightIcon />} text="Next" textFirst />
        <PageLink href={href(count)} disabled={current >= count} label="Last page" icon={<ChevronsRightIcon />} className="hidden sm:inline-flex" />
      </nav>
    </div>
  );
}

/** First / previous / next / last. The icon turns into a spinner while its page loads; the word shows on phones only. */
function PageLink({
  href,
  disabled,
  label,
  icon,
  text,
  textFirst = false,
  className,
}: {
  href: string;
  disabled: boolean;
  label: string;
  icon: React.ReactNode;
  text?: string;
  textFirst?: boolean;
  className?: string;
}) {
  const classes = cn("min-w-7 sm:px-0", className);
  const word = text ? <span className="sm:hidden">{text}</span> : null;
  if (disabled) {
    return (
      <Button variant="outline" size="sm" disabled aria-label={label} className={classes}>
        {textFirst && word}
        {icon}
        {!textFirst && word}
      </Button>
    );
  }
  return (
    <Button variant="outline" size="sm" className={classes} asChild>
      <Link href={href} aria-label={label} title={label}>
        {textFirst && word}
        <LinkPending idle={icon} />
        {!textFirst && word}
      </Link>
    </Button>
  );
}
