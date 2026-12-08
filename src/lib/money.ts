import { Decimal as BaseDecimal } from "decimal.js";

/**
 * Money and quantity arithmetic. JavaScript numbers are binary floats (0.1 + 0.2 !== 0.3),
 * so every monetary calculation uses Decimal. Prisma returns Decimal for @db.Decimal columns
 * and accepts Decimal or string when writing.
 *
 * Rounding rule (BUSINESS_RULES SAL-11): round each line half-up to 2 decimals;
 * a document total is the sum of its rounded lines.
 */
/** decimal.js with enough precision for qty × cost products (default is 20 significant digits). */
export const Decimal = BaseDecimal.clone({ precision: 40, rounding: BaseDecimal.ROUND_HALF_UP });
export type Decimal = BaseDecimal;

/** Accepts numbers, numeric strings, our Decimal, or Prisma's Decimal (anything with toString()). */
export type DecimalInput = BaseDecimal.Value | { toString(): string };

export function dec(value: DecimalInput): Decimal {
  if (value instanceof Decimal) return value;
  return new Decimal(typeof value === "object" ? value.toString() : value);
}

/** Round to currency precision (2 dp, half-up). */
export function roundMoney(value: DecimalInput): Decimal {
  return dec(value).toDecimalPlaces(2, BaseDecimal.ROUND_HALF_UP);
}

/** Round a unit cost (4 dp, half-up), used for weighted average cost. */
export function roundCost(value: DecimalInput): Decimal {
  return dec(value).toDecimalPlaces(4, BaseDecimal.ROUND_HALF_UP);
}

export function sumMoney(values: DecimalInput[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(dec(v)), dec(0));
}

/** "12,345.50": for display only; never parse this back. */
export function formatAmount(value: DecimalInput): string {
  const fixed = roundMoney(value).toFixed(2);
  const [intPart, frac] = fixed.split(".");
  const negative = intPart.startsWith("-");
  const digits = negative ? intPart.slice(1) : intPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}.${frac}`;
}

/** "LKR 12,345.50" */
export function formatMoney(value: DecimalInput, currency = "LKR"): string {
  return `${currency} ${formatAmount(value)}`;
}

/** Validates a user-entered money string: non-negative, at most 2 decimals. */
export const MONEY_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;

export function minDecimal(a: DecimalInput, b: DecimalInput): Decimal {
  const x = dec(a);
  const y = dec(b);
  return x.lt(y) ? x : y;
}

export function maxDecimal(a: DecimalInput, b: DecimalInput): Decimal {
  const x = dec(a);
  const y = dec(b);
  return x.gt(y) ? x : y;
}
