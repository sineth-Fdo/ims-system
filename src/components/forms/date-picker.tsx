"use client";

import { useState } from "react";
import { CalendarIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { dateOnlyToLocal, formatDateOnly, isDateOnly, localDateString, localToDateOnly } from "@/lib/dates";
import { cn } from "@/lib/utils";

/**
 * A calendar day picked from a calendar, never typed. The value is the same YYYY-MM-DD string
 * the forms, URLs and API use ("" for none), so nothing else changes.
 *
 * Days are plain calendar days: they are turned into a local Date only to show the calendar
 * (midnight in the browser's zone, and back with the local getters), so a browser in another
 * timezone can never shift the chosen day. `today` is the shop's day (worked out on the server
 * where the page has it); it marks today, backs the "Today" button and is the default `max` for
 * dates that can't be in the future.
 */

export type DatePickerProps = {
  value: string;
  onChange: (value: string) => void;
  /** Earliest / latest day that can be picked (YYYY-MM-DD). */
  min?: string;
  max?: string;
  /** The shop's today (YYYY-MM-DD). Defaults to today in the default shop timezone. */
  today?: string;
  /** Offer "Clear" (optional dates). */
  clearable?: boolean;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  onBlur?: () => void;
};

export function DatePicker({
  value,
  onChange,
  min,
  max,
  today: todayProp,
  clearable,
  placeholder = "Pick a date",
  disabled,
  id,
  className,
  onBlur,
  ...aria
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const today = todayProp ?? localDateString();
  const selected = dateOnlyToLocal(value);
  const minDate = dateOnlyToLocal(min);
  const maxDate = dateOnlyToLocal(max);
  const todayAllowed = (!min || today >= min) && (!max || today <= max);
  // The month and year menus run from 2000 (or `min`) to five years ahead (or `max`).
  const startMonth = minDate ?? new Date(2000, 0, 1);
  const endMonth = maxDate ?? new Date(Number(today.slice(0, 4)) + 5, 11, 31);

  function pick(next: string) {
    onChange(next);
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onBlur?.();
      }}
    >
      <div className={cn("relative", className)}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            aria-haspopup="dialog"
            {...aria}
            className={cn(
              "w-full justify-start gap-2 px-3 text-left font-normal tabular-nums aria-invalid:border-destructive aria-invalid:ring-destructive/20",
              clearable && value && "pr-8",
              !value && "text-muted-foreground",
            )}
          >
            <CalendarIcon className="text-muted-foreground" aria-hidden />
            <span className="truncate">{value && isDateOnly(value) ? formatDateOnly(value) : placeholder}</span>
          </Button>
        </PopoverTrigger>
        {clearable && value && !disabled && (
          <button
            type="button"
            aria-label={`Clear ${aria["aria-label"] ?? "the date"}`}
            className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            onClick={() => onChange("")}
          >
            <XIcon className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          autoFocus
          captionLayout="dropdown"
          weekStartsOn={1}
          today={dateOnlyToLocal(today)}
          selected={selected}
          defaultMonth={selected ?? (todayAllowed ? dateOnlyToLocal(today) : (maxDate ?? minDate))}
          startMonth={startMonth}
          endMonth={endMonth}
          disabled={[...(minDate ? [{ before: minDate }] : []), ...(maxDate ? [{ after: maxDate }] : [])]}
          onSelect={(date) => date && pick(localToDateOnly(date))}
        />
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
          {todayAllowed ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => pick(today)}>
              Today
            </Button>
          ) : (
            <span />
          )}
          {clearable && value && (
            <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => pick("")}>
              Clear
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The same picker for a plain HTML form (a GET form on a server page): it keeps its own value and
 * submits it under `name` through a hidden input.
 */
export function DatePickerInput({ name, defaultValue = "", ...props }: Omit<DatePickerProps, "value" | "onChange"> & { name: string; defaultValue?: string }) {
  const [value, setValue] = useState(defaultValue);
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <DatePicker value={value} onChange={setValue} {...props} />
    </>
  );
}
