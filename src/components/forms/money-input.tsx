"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { caretAfter, cleanAmountInput, displayAmountText, groupAmountText, significantChars } from "@/lib/money-input";
import { cn } from "@/lib/utils";

type MoneyInputProps = Omit<React.ComponentProps<"input">, "value" | "onChange" | "type" | "defaultValue"> & {
  /** The plain value, without commas ("12345.50"). */
  value: string | null | undefined;
  /** Called with the plain value as the user types. */
  onValueChange: (value: string) => void;
  /** Decimals that may be typed (default 2). */
  decimals?: number;
  /** Also accept a percentage ("5%"), e.g. for discounts. */
  allowPercent?: boolean;
};

/**
 * A text box for amounts: shows "12,345.50" while the form value stays "12345.50".
 * Commas appear as you type and the caret stays where you are typing; two decimals are shown
 * when you leave the box. See lib/money-input.ts.
 */
export function MoneyInput({ value, onValueChange, decimals = 2, allowPercent = false, onFocus, onBlur, className, ref, ...props }: MoneyInputProps) {
  const [editing, setEditing] = useState(false);
  // Re-render even when a rejected key leaves the value unchanged, so the caret is put back.
  const [, rerender] = useState(0);
  const inner = useRef<HTMLInputElement | null>(null);
  const caret = useRef<number | null>(null);
  const shown = editing ? groupAmountText(value) : displayAmountText(value);

  useLayoutEffect(() => {
    const el = inner.current;
    if (caret.current === null || !el || document.activeElement !== el) return;
    const at = caretAfter(el.value, caret.current);
    el.setSelectionRange(at, at);
    caret.current = null;
  });

  return (
    <Input
      {...props}
      ref={(el) => {
        inner.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      className={cn("tabular-nums", className)}
      value={shown}
      onFocus={(e) => {
        setEditing(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setEditing(false);
        onBlur?.(e);
      }}
      onChange={(e) => {
        const typed = e.target.value;
        const before = significantChars(typed.slice(0, e.target.selectionStart ?? typed.length));
        const plain = cleanAmountInput(typed, { decimals, allowPercent });
        caret.current = Math.min(before, significantChars(plain));
        if (plain === (value ?? "")) rerender((n) => n + 1);
        else onValueChange(plain);
      }}
    />
  );
}
