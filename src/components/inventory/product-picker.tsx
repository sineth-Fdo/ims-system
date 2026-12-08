"use client";

import { useEffect, useId, useRef, useState } from "react";
import { SearchIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api, errorMessage } from "@/lib/api/client";
import { formatQty } from "@/lib/inventory/labels";
import type { StockLookupRow } from "@/services/inventory.service";

/**
 * Search box that finds products (name, SKU, brand or any part number) and shows their stock.
 * Keyboard: ↑/↓ to move, Enter to pick, Esc to close.
 */
export function ProductPicker({
  onPick,
  excludeIds,
  stockOf,
  placeholder = "Search products to add…",
  endpoint = "/api/inventory/lookup",
}: {
  onPick: (product: StockLookupRow) => void;
  excludeIds: Set<string>;
  stockOf: (p: StockLookupRow) => string;
  placeholder?: string;
  /** Lookup API to search (each form has its own, with its own permission). */
  endpoint?: string;
}) {
  const listId = useId();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<StockLookupRow[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (!term) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const rows = await api<StockLookupRow[]>(`${endpoint}?q=${encodeURIComponent(term)}`, { signal: controller.signal });
        setResults(rows);
        setActive(0);
        setOpen(true);
      } catch (e) {
        if (!controller.signal.aborted) setError(errorMessage(e));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, endpoint]);

  const visible = q.trim() ? results.filter((r) => !excludeIds.has(r.id)) : [];

  function pick(row: StockLookupRow) {
    onPick(row);
    setQ("");
    setResults([]);
    setOpen(false);
    inputRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, visible.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      // Never submit the form from the search box.
      e.preventDefault();
      if (open && visible[active]) pick(visible[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        ref={inputRef}
        role="combobox"
        aria-expanded={open && visible.length > 0}
        aria-controls={listId}
        aria-activedescendant={open && visible[active] ? `${listId}-${visible[active].id}` : undefined}
        aria-label={placeholder}
        autoComplete="off"
        placeholder={placeholder}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          if (!e.target.value.trim()) setOpen(false);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => visible.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="pl-8"
      />
      {loading && <Spinner className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground" />}
      {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
      {open && q.trim() && !loading && (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-80 w-full overflow-auto rounded-md border bg-popover p-1 text-sm shadow-md">
          {visible.length === 0 ? (
            <li className="px-3 py-2 text-muted-foreground">No products found.</li>
          ) : (
            visible.map((row, i) => (
              <li
                key={row.id}
                id={`${listId}-${row.id}`}
                role="option"
                aria-selected={i === active}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-sm px-3 py-2 ${i === active ? "bg-accent text-accent-foreground" : ""}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(row)}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{row.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    <span className="font-mono">{row.sku}</span>
                    {row.brand ? ` · ${row.brand}` : ""}
                    {row.status === "INACTIVE" ? " · inactive" : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                  {formatQty(stockOf(row))} {row.unit}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
