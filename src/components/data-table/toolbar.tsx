"use client";

import { useEffect, useRef, useState } from "react";
import { SearchIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useUrlParams } from "./url-state";

/** Debounced search box bound to ?q= */
export function SearchInput({ placeholder = "Search…", param = "q" }: { placeholder?: string; param?: string }) {
  const { searchParams, setParams, isPending } = useUrlParams();
  const [value, setValue] = useState(searchParams.get(param) ?? "");
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => setParams({ [param]: value.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to typing
  }, [value]);

  return (
    <div className="relative w-full sm:max-w-xs">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="pl-8"
      />
      {isPending && <Spinner className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground" />}
    </div>
  );
}

/**
 * Dropdown filter bound to a URL parameter. The "all" option removes the parameter.
 * `clears` lists dependent parameters to drop when this one changes (e.g. model when the make changes).
 */
export function FilterSelect({
  param,
  label,
  options,
  allLabel = "All",
  clears = [],
}: {
  param: string;
  label: string;
  options: { value: string; label: string }[];
  allLabel?: string;
  clears?: string[];
}) {
  const { searchParams, setParams } = useUrlParams();
  const current = searchParams.get(param) ?? "__all";
  return (
    <Select
      value={current}
      onValueChange={(v) => setParams({ [param]: v === "__all" ? null : v, ...Object.fromEntries(clears.map((c) => [c, null])) })}
    >
      <SelectTrigger aria-label={label} className="w-full sm:w-44">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__all">{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Toolbar({ children }: { children: React.ReactNode }) {
  return <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">{children}</div>;
}
