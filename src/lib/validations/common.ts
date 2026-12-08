import { z } from "zod";
import { isDateOnly } from "@/lib/dates";

/** Shared building blocks. These schemas run in the browser (forms) and on the server (API). */

export const uuid = z.uuid({ message: "Invalid id" });

export const requiredText = (max: number, label = "This field") =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} must be at most ${max} characters`);

/** Optional text: empty strings become null, so the DB stores NULL rather than "". */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Must be at most ${max} characters`)
    .nullish()
    .transform((v) => (v ? v : null));

export const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address").max(254));

export const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .nullish()
  .transform((v) => (v ? v : null))
  .pipe(z.email("Enter a valid email address").max(254).nullable());

export const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number");

export const optionalPhone = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .pipe(phone.nullable());

/**
 * List endpoints: ?page=1&pageSize=20&q=... A bad page or page size (hand-edited or old link)
 * falls back to its default instead of failing the whole query, so the list's other filters stay.
 */
export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1).catch(1),
  pageSize: z.coerce.number().int().min(5).max(100).default(20).catch(20),
  q: z.string().trim().max(100).optional(),
});

export type Paginated<T> = { rows: T[]; total: number; page: number; pageSize: number };

/** "12,345.50" → "12345.50": amounts may arrive with thousands separators (as they are displayed). */
export const withoutThousandsSeparators = (v: string) => v.replace(/,/g, "");

/**
 * Money typed by a user: non-negative, at most 2 decimals. Kept as a string so it never becomes a
 * float. Commas are accepted and removed ("1,250.50" → "1250.50").
 */
export const money = z
  .string()
  .trim()
  .transform(withoutThousandsSeparators)
  .pipe(z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 1250 or 1250.50"));

export const optionalMoney = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .pipe(money.nullable());

/** Quantity typed by a user: non-negative, at most 3 decimals. */
export const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, "Enter a number like 5 or 2.5");

export const isWholeNumber = (value: string) => !value.includes(".") || /\.0*$/.test(value);

/** Optional reference picked from a list. "", null and "none" all mean "not set". */
export const optionalRef = z
  .union([z.uuid({ message: "Invalid selection" }), z.literal(""), z.literal("none")])
  .nullish()
  .transform((v) => (v && v !== "none" ? v : null));

/** Optional whole number typed into a text box ("" → null). */
export const optionalInt = (min: number, max: number) =>
  z
    .union([z.number(), z.string().trim()])
    .nullish()
    .transform((v, ctx) => {
      if (v === null || v === undefined || v === "") return null;
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({ code: "custom", message: `Enter a whole number from ${min} to ${max}` });
        return z.NEVER;
      }
      return n;
    });

/** ?status=active|inactive filter shared by master-data lists. */
export const activeStatusFilter = z.enum(["active", "inactive"]).optional().catch(undefined);

/** True for "0", "0.0", "000.00": a typed amount or quantity that is zero. */
export const isZeroText = (v: string) => /^0*(\.0*)?$/.test(v);

/** A money amount above zero (payments, opening balances). */
export const positiveMoney = money.refine((v) => !isZeroText(v), "Enter an amount above 0");

/** A calendar date typed as YYYY-MM-DD (invoice dates, payment dates, report ranges). */
export const dateOnly = z
  .string()
  .trim()
  .refine(isDateOnly, "Enter a date like 2026-12-31");

export const optionalDateOnly = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .pipe(dateOnly.nullable());

/** Cancelling or voiding a document always needs a reason (it goes into the audit log). */
export const reasonSchema = z.object({ reason: requiredText(200, "Reason") });
export type ReasonInput = z.infer<typeof reasonSchema>;
