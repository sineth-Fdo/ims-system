import { formatAmount } from "./money";

/**
 * Amount boxes show amounts the way they are printed: "12,345.50". The form keeps the plain value
 * ("12345.50"), so validation, totals and the API never see the commas.
 *
 *   * while typing: commas are added to the whole-number part as you go, at most `decimals`
 *     decimals are kept, and anything that isn't a digit or the decimal point is dropped
 *   * when the box loses focus: always two decimals ("1,250" → "1,250.00")
 *
 * With `allowPercent`, a trailing "%" is kept ("5%"), for discounts typed as a percentage.
 */

const MAX_WHOLE_DIGITS = 12;

/** What the user typed (with or without commas) → the plain value to store. */
export function cleanAmountInput(typed: string, { decimals = 2, allowPercent = false }: { decimals?: number; allowPercent?: boolean } = {}): string {
  const percent = allowPercent && typed.includes("%");
  const s = typed.replace(/[^\d.]/g, "");
  const dot = s.indexOf(".");
  let whole = dot >= 0 ? s.slice(0, dot) : s;
  const fraction = dot >= 0 ? s.slice(dot + 1).replace(/\./g, "").slice(0, decimals) : null;
  whole = whole.replace(/^0+(?=\d)/, "").slice(0, MAX_WHOLE_DIGITS);
  if (fraction !== null && whole === "") whole = "0";
  const keepDot = fraction !== null && decimals > 0;
  return `${whole}${keepDot ? `.${fraction}` : ""}${percent ? "%" : ""}`;
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** The plain value as shown while typing: "12345.5" → "12,345.5" (keeps a trailing "." or "%"). */
export function groupAmountText(plain: string | null | undefined): string {
  if (!plain) return "";
  const m = /^(\d*)(\.\d*)?(%?)$/.exec(plain);
  if (!m) return plain;
  return `${group(m[1])}${m[2] ?? ""}${m[3]}`;
}

/** The plain value as shown when not editing: "12345.5" → "12,345.50". Percentages and blanks stay as they are. */
export function displayAmountText(plain: string | null | undefined): string {
  if (!plain) return "";
  if (/^\d+(\.\d*)?$/.test(plain) || /^\.\d+$/.test(plain)) return formatAmount(plain.endsWith(".") ? plain.slice(0, -1) : plain);
  return groupAmountText(plain);
}

/** Where the caret goes after re-formatting: after the same number of digits / "." / "%" as before. */
export function caretAfter(formatted: string, significantBefore: number): number {
  if (significantBefore <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/[\d.%]/.test(formatted[i])) seen++;
    if (seen === significantBefore) return i + 1;
  }
  return formatted.length;
}

export const significantChars = (text: string) => text.replace(/[^\d.%]/g, "").length;
