import { z } from "zod";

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

/** List endpoints: ?page=1&pageSize=20&q=... */
export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(100).default(20),
  q: z.string().trim().max(100).optional(),
});

export type Paginated<T> = { rows: T[]; total: number; page: number; pageSize: number };

/** Money typed by a user: non-negative, at most 2 decimals. Kept as a string so it never becomes a float. */
export const money = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 1250 or 1250.50");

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
