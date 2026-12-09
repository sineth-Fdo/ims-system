"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { CarIcon, PackageIcon, PlusIcon, RotateCcwIcon, SearchIcon, ShoppingCartIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/api/client";
import { dec, formatAmount } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { publicImageUrl } from "@/lib/storage/constants";
import { cn } from "@/lib/utils";
import { POS_CATALOG_PAGE_SIZE, type PosCatalogSort } from "@/lib/validations/sales";
import type { PosCatalogPage, SaleLookupRow } from "@/services/sale.service";

/**
 * The till's product grid. One box does both jobs: typing filters the grid (name, SKU, part
 * number, brand or vehicle, e.g. "axio 2014 pad"), and a scanned code (typed + Enter) adds the
 * matching product straight to the sale. Filters narrow by category, brand, the customer's vehicle
 * and stock; the sort defaults to best sellers, so the common parts are on the first screen.
 *
 * Kept light for a machine that runs all day:
 *   * pages of 24 load as the grid scrolls (wide screens; "Show more" elsewhere), one query each,
 *     total included; earlier results stay visible, dimmed, while new ones load, so the grid
 *     never flashes empty;
 *   * answers are cached for a minute per search, so going back to a previous filter is instant;
 *     nothing cached before a completed sale is reused (stock changed);
 *   * cards are memoized: changing the cart only re-renders the cards whose "in cart" count changed;
 *   * photos are the 320 px thumbnails, loaded lazily; off-screen cards skip layout and paint.
 * Keyboard: ↓ from the search box goes to the grid, arrow keys move between cards, Enter adds;
 * typing or scanning anywhere outside a field goes to the search box.
 */

export type PosCatalogOptions = {
  categories: { value: string; label: string }[];
  brands: { value: string; label: string }[];
  makes: { id: string; name: string }[];
  models: { id: string; name: string; makeId: string }[];
};

type Filters = {
  categoryId: string;
  brandId: string;
  makeId: string;
  modelId: string;
  year: string;
  inStock: boolean;
  sort: PosCatalogSort;
};

const ALL = "all";
const DEFAULT_FILTERS: Filters = { categoryId: ALL, brandId: ALL, makeId: ALL, modelId: ALL, year: "", inStock: false, sort: "popular" };
const SORT_LABELS: Record<PosCatalogSort, string> = {
  popular: "Best sellers",
  name: "Name A–Z",
  price_asc: "Price: low to high",
  price_desc: "Price: high to low",
  stock: "Most in stock",
};
const PREFS_KEY = "pos-browser:v1";
const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 40;

// Per browser tab: answers by query string. Small and short-lived; stock changes are what matter.
const cache = new Map<string, { at: number; page: PosCatalogPage }>();

function cacheGet(key: string) {
  const hit = cache.get(key);
  if (!hit || Date.now() - hit.at > CACHE_TTL_MS) return null;
  return hit.page;
}

function cacheSet(key: string, page: PosCatalogPage) {
  cache.delete(key);
  cache.set(key, { at: Date.now(), page });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
}

function queryString(q: string, f: Filters, page: number) {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (f.categoryId !== ALL) p.set("categoryId", f.categoryId);
  if (f.brandId !== ALL) p.set("brandId", f.brandId);
  if (f.modelId !== ALL) p.set("modelId", f.modelId);
  else if (f.makeId !== ALL) p.set("makeId", f.makeId);
  if (/^(19|20)\d{2}$/.test(f.year)) p.set("year", f.year);
  if (f.inStock) p.set("inStock", "true");
  p.set("sort", f.sort);
  p.set("page", String(page));
  p.set("pageSize", String(POS_CATALOG_PAGE_SIZE));
  return p.toString();
}

/** `epoch` changes after each sale, so answers cached before it (old stock) are never reused. */
async function fetchCatalog(qs: string, epoch: number, signal?: AbortSignal): Promise<PosCatalogPage> {
  const key = `${epoch}|${qs}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const page = await api<PosCatalogPage>(`/api/sales/catalog?${qs}`, { signal });
  cacheSet(key, page);
  return page;
}

function readPrefs(): Pick<Filters, "inStock" | "sort"> {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Filters>;
    return {
      inStock: raw.inStock === true,
      sort: raw.sort && raw.sort in SORT_LABELS ? raw.sort : DEFAULT_FILTERS.sort,
    };
  } catch {
    return { inStock: DEFAULT_FILTERS.inStock, sort: DEFAULT_FILTERS.sort };
  }
}

type Results = { key: string; rows: SaleLookupRow[]; total: number; pages: number };

export function PosProductBrowser({
  searchRef,
  onAdd,
  cartQty,
  currency,
  options,
  refreshKey,
}: {
  searchRef: React.RefObject<HTMLInputElement | null>;
  onAdd: (row: SaleLookupRow) => void;
  /** Quantity of each product already on the sale, by product id. */
  cartQty: Map<string, string>;
  currency: string;
  options: PosCatalogOptions;
  /** Changes after each completed sale: cached stock is out of date. */
  refreshKey: number;
}) {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState(""); // q after the typing pause
  const [filters, setFilters] = useState<Filters>(() => ({ ...DEFAULT_FILTERS, ...readPrefs() }));
  const [results, setResults] = useState<Results | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null); // from "show more" or a scan
  const [retries, setRetries] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  // A stable add handler, so memoized cards don't re-render when the till re-renders.
  const onAddRef = useRef(onAdd);
  useEffect(() => {
    onAddRef.current = onAdd;
  });
  const add = useCallback((row: SaleLookupRow) => onAddRef.current(row), []);

  const baseKey = queryString(term, filters, 1);
  // What the grid should show: this search, as of the last sale (refreshKey), retried n times.
  const requestKey = `${refreshKey}.${retries}|${baseKey}`;
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null);
  const loading = settled?.key !== requestKey;
  const loadError = settled?.key === requestKey ? settled.error : null;

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ inStock: filters.inStock, sort: filters.sort }));
  }, [filters.inStock, filters.sort]);

  // Debounce typing; an emptied box updates at once.
  useEffect(() => {
    const next = q.trim();
    if (next === term) return;
    const timer = setTimeout(() => setTerm(next), next ? 250 : 0);
    return () => clearTimeout(timer);
  }, [q, term]);

  // First page for the current search and filters; again after a sale (refreshKey: stock changed).
  // Earlier results stay on screen meanwhile.
  useEffect(() => {
    const controller = new AbortController();
    fetchCatalog(baseKey, refreshKey, controller.signal).then(
      (page) => {
        setResults({ key: baseKey, rows: page.rows, total: page.total, pages: 1 });
        setError(null);
        setSettled({ key: requestKey, error: null });
      },
      (e) => {
        if (!controller.signal.aborted) setSettled({ key: requestKey, error: errorMessage(e) });
      },
    );
    return () => controller.abort();
  }, [baseKey, refreshKey, requestKey]);

  const current = results?.key === baseKey ? results : null;
  const hasMore = !!current && current.rows.length < current.total;

  const loadMore = useCallback(async () => {
    if (!current || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchCatalog(queryString(term, filters, current.pages + 1), refreshKey);
      setResults((r) => {
        if (!r || r.key !== current.key) return r;
        // Offsets can shift when stock or sales change between pages: never show a product twice.
        const seen = new Set(r.rows.map((x) => x.id));
        return { ...r, rows: [...r.rows, ...page.rows.filter((x) => !seen.has(x.id))], total: page.total, pages: r.pages + 1 };
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }, [current, loadingMore, hasMore, term, filters, refreshKey]);

  // Load the next page shortly before the end of the grid comes into view. Only on wide screens:
  // narrower ones have the sale under the grid, which an endless grid would push out of reach.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const wide = window.matchMedia("(min-width: 80rem)");
    const observer = new IntersectionObserver((entries) => entries[0]?.isIntersecting && wide.matches && void loadMore(), { rootMargin: "600px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadMore]);

  // Typing (or a scanner) while focus is on a card or anywhere outside a field goes to the search
  // box. Otherwise a scan after pressing Add would be lost, and its final Enter would press the
  // focused card's Add button: the wrong product on the sale.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key.length !== 1 || e.key === " " || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.isContentEditable || el.closest("input, textarea, select, [role='dialog'], [role='listbox'], [role='menu']"))) return;
      if (document.querySelector("[role='dialog'], [role='alertdialog']")) return;
      searchRef.current?.focus(); // the key itself then lands in the box
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [searchRef]);

  function setFilter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setFilters((f) => {
      const next = { ...f, [key]: value };
      if (key === "makeId") next.modelId = ALL; // a model belongs to one make
      return next;
    });
  }

  const activeFilters =
    filters.categoryId !== ALL || filters.brandId !== ALL || filters.makeId !== ALL || filters.modelId !== ALL || filters.year !== "" || filters.inStock;

  function clearAll() {
    setFilters((f) => ({ ...DEFAULT_FILTERS, sort: f.sort }));
    setQ("");
    setTerm("");
    searchRef.current?.focus();
  }

  /** Enter in the box: a scanned or typed code adds its product at once; otherwise go to the grid. */
  async function onEnter() {
    const value = q.trim();
    if (!value) return;
    let rows = current && term === value ? current.rows : null;
    if (!rows) {
      setTerm(value);
      try {
        rows = (await fetchCatalog(queryString(value, filters, 1), refreshKey)).rows;
      } catch (e) {
        setError(errorMessage(e));
        return;
      }
    }
    const exact = rows.filter((r) => r.exact);
    const pick = exact.length === 1 ? exact[0] : rows.length === 1 ? rows[0] : null;
    if (pick) {
      add(pick);
      setQ("");
      setTerm("");
      searchRef.current?.focus();
    } else {
      focusCard(0);
    }
  }

  function cardButtons() {
    return [...(gridRef.current?.querySelectorAll<HTMLButtonElement>("button[data-pos-add]") ?? [])];
  }

  function focusCard(index: number) {
    const buttons = cardButtons();
    buttons[Math.max(0, Math.min(index, buttons.length - 1))]?.focus();
  }

  function onGridKeyDown(e: React.KeyboardEvent) {
    const buttons = cardButtons();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0 || !gridRef.current) return;
    const columns = getComputedStyle(gridRef.current).gridTemplateColumns.split(" ").length || 1;
    const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[e.key];
    if (move === undefined) return;
    e.preventDefault();
    if (index + move < 0) searchRef.current?.focus();
    else focusCard(index + move);
  }

  const models = useMemo(() => options.models.filter((m) => m.makeId === filters.makeId), [options.models, filters.makeId]);
  const shown = current ?? results; // keep the previous results visible while the new ones load

  return (
    <section aria-label="Products" className="space-y-3">
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          ref={searchRef}
          type="search"
          aria-label="Search or scan products"
          aria-controls="pos-product-grid"
          autoComplete="off"
          placeholder="Search or scan: name, SKU, part number, vehicle (e.g. corolla 2015 filter)   F2"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
              e.preventDefault();
              void onEnter();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              focusCard(0);
            } else if (e.key === "Escape" && q) {
              e.preventDefault();
              setQ("");
            }
          }}
          className="h-12 pr-10 pl-10 text-base"
        />
        {loading && <Spinner className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground" />}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <FilterSelect
          label="Category"
          value={filters.categoryId}
          onChange={(v) => setFilter("categoryId", v)}
          allLabel="All categories"
          options={options.categories}
          className="w-48"
        />
        <FilterSelect label="Brand" value={filters.brandId} onChange={(v) => setFilter("brandId", v)} allLabel="All brands" options={options.brands} className="w-40" />
        <div className="flex items-end gap-2 rounded-md border border-dashed px-2 pt-1 pb-2">
          <CarIcon className="mb-2 size-4 text-muted-foreground" aria-hidden />
          <FilterSelect
            label="Make"
            value={filters.makeId}
            onChange={(v) => setFilter("makeId", v)}
            allLabel="Any make"
            options={options.makes.map((m) => ({ value: m.id, label: m.name }))}
            className="w-32"
          />
          <FilterSelect
            label="Model"
            value={filters.modelId}
            onChange={(v) => setFilter("modelId", v)}
            allLabel={filters.makeId === ALL ? "Pick a make" : "Any model"}
            options={models.map((m) => ({ value: m.id, label: m.name }))}
            disabled={filters.makeId === ALL}
            className="w-32"
          />
          <div className="grid gap-1">
            <Label htmlFor="pos-year" className="text-xs text-muted-foreground">
              Year
            </Label>
            <Input
              id="pos-year"
              inputMode="numeric"
              placeholder="e.g. 2015"
              maxLength={4}
              className="h-9 w-24"
              value={filters.year}
              onChange={(e) => setFilter("year", e.target.value.replace(/\D/g, ""))}
            />
          </div>
        </div>
        <div className="flex h-9 items-center gap-2 px-1">
          <Switch id="pos-in-stock" checked={filters.inStock} onCheckedChange={(v) => setFilter("inStock", v)} />
          <Label htmlFor="pos-in-stock" className="text-sm font-normal">
            In stock only
          </Label>
        </div>
        <div className="ml-auto flex items-end gap-2">
          <FilterSelect
            label="Sort"
            value={filters.sort}
            onChange={(v) => setFilter("sort", v as PosCatalogSort)}
            options={Object.entries(SORT_LABELS).map(([value, label]) => ({ value, label }))}
            className="w-44"
          />
          {(activeFilters || q) && (
            <Button variant="ghost" size="sm" className="h-9" onClick={clearAll}>
              <XIcon aria-hidden />
              Clear
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between text-sm text-muted-foreground" aria-live="polite">
        <span>
          {shown ? (
            <>
              {shown.total.toLocaleString()} product{shown.total === 1 ? "" : "s"}
              {term && <> for &ldquo;{term}&rdquo;</>}
              {filters.sort === "popular" && !term && " · best sellers of the last 90 days first"}
            </>
          ) : (
            "Loading products…"
          )}
        </span>
      </div>

      {(loadError ?? error) && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <span>Couldn&apos;t load products: {loadError ?? error}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (loadError) setRetries((n) => n + 1);
              else {
                setError(null);
                void loadMore();
              }
            }}
          >
            <RotateCcwIcon aria-hidden /> Try again
          </Button>
        </div>
      )}

      {!shown ? (
        <GridSkeleton />
      ) : shown.rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-14 text-center">
          <PackageIcon className="size-8 text-muted-foreground" aria-hidden />
          <p className="font-medium">No products match</p>
          <p className="text-sm text-muted-foreground">Try fewer words, a part number, or fewer filters.</p>
          {(activeFilters || q) && (
            <Button variant="outline" size="sm" className="mt-2" onClick={clearAll}>
              Clear search and filters
            </Button>
          )}
        </div>
      ) : (
        <>
          <div
            id="pos-product-grid"
            ref={gridRef}
            onKeyDown={onGridKeyDown}
            className={cn(
              "grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5",
              loading && "opacity-60",
            )}
          >
            {shown.rows.map((row) => (
              <ProductCard key={row.id} row={row} inCart={cartQty.get(row.id)} currency={currency} onAdd={add} />
            ))}
          </div>
          <div ref={sentinelRef} aria-hidden />
          {hasMore && (
            <div className="flex justify-center pt-1">
              <Button variant="outline" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore && <Spinner />}
                Show more ({(current!.total - current!.rows.length).toLocaleString()} left)
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
  allLabel,
  disabled,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  allLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger aria-label={label} className={cn("h-9", className)}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {allLabel && <SelectItem value={ALL}>{allLabel}</SelectItem>}
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const ProductCard = memo(function ProductCard({
  row,
  inCart,
  currency,
  onAdd,
}: {
  row: SaleLookupRow;
  inCart: string | undefined;
  currency: string;
  onAdd: (row: SaleLookupRow) => void;
}) {
  const stock = dec(row.stock);
  const out = stock.lte(0);
  const noPrice = dec(row.sellingPrice).lte(0);
  const allInCart = !!inCart && dec(inCart).gte(stock) && !out;
  const blocked = out || !row.sellable || allInCart;
  const reason = out ? "Out of stock" : noPrice ? "No selling price yet" : !row.sellable ? "Can't be sold" : allInCart ? "All the stock is already on this sale" : undefined;

  return (
    // Off-screen cards skip layout and paint; the intrinsic size keeps the scrollbar steady.
    <article className="flex flex-col overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xs [contain-intrinsic-size:auto_320px] [content-visibility:auto]">
      <div className="relative aspect-[4/3] bg-muted">
        {row.thumbPath ? (
          <Image
            src={publicImageUrl(row.thumbPath)}
            alt=""
            fill
            className={cn("object-cover", out && "grayscale")}
          />
        ) : (
          <div className="flex size-full items-center justify-center">
            <PackageIcon className="size-10 text-muted-foreground/50" aria-hidden />
          </div>
        )}
        <span
          className={cn(
            "absolute top-2 left-2 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums shadow-xs",
            out
              ? "bg-destructive text-white"
              : row.lowStock
                ? "bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-50"
                : "bg-background/90 text-foreground",
          )}
        >
          {out ? "Out of stock" : `${formatQty(row.stock)} ${row.unit}${row.lowStock ? " · low" : ""}`}
        </span>
        {inCart && (
          <Badge className="absolute top-2 right-2 gap-1 tabular-nums shadow-xs">
            <ShoppingCartIcon className="size-3" aria-hidden />
            {formatQty(inCart)}
          </Badge>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-0.5 p-3">
        <h3 className="line-clamp-2 text-sm leading-snug font-medium" title={row.name}>
          {row.name}
        </h3>
        <p className="truncate text-xs text-muted-foreground">
          <span className="font-mono">{row.sku}</span>
          {row.brand && ` · ${row.brand}`}
        </p>
        {row.partNumber && <p className="truncate text-xs text-muted-foreground">Part no. {row.partNumber}</p>}
        <div className="mt-auto flex items-end justify-between gap-2 pt-2">
          <span className="min-w-0 tabular-nums">
            {noPrice ? (
              <span className="text-xs text-destructive">No price</span>
            ) : (
              <>
                <span className="text-xs text-muted-foreground">{currency} </span>
                <span className="font-semibold">{formatAmount(row.sellingPrice)}</span>
              </>
            )}
          </span>
          <Button
            type="button"
            size="sm"
            data-pos-add=""
            aria-disabled={blocked || undefined}
            aria-label={`Add ${row.name} to the sale${reason ? ` (${reason})` : ""}`}
            title={reason}
            className={cn("shrink-0", blocked && "cursor-not-allowed opacity-50")}
            onClick={() => (blocked ? toast.error(`${row.name}: ${reason}`) : onAdd(row))}
          >
            <PlusIcon aria-hidden />
            Add
          </Button>
        </div>
      </div>
    </article>
  );
});

function GridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-lg border">
          <Skeleton className="aspect-[4/3] rounded-none" />
          <div className="space-y-2 p-3">
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-3 w-1/2" />
            <div className="flex items-center justify-between pt-2">
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-8 w-16" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
