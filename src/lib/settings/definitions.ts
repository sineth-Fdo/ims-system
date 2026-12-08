import { z } from "zod";
import { optionalEmail, optionalPhone, optionalText, requiredText } from "@/lib/validations/common";

/**
 * Typed system settings. Each key stores one JSON object in system_setting.value, validated
 * by its schema on write and merged over its defaults on read. A new key just needs an
 * entry here, with no migration. Business-specific values are never hardcoded elsewhere.
 */

const prefix = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{1,6}$/, "1–6 letters");

export const SETTINGS = {
  "shop.profile": {
    label: "Shop profile",
    schema: z.object({
      name: requiredText(120, "Shop name"),
      address: optionalText(300),
      phone: optionalPhone,
      email: optionalEmail,
      businessRegistrationNo: optionalText(60),
      receiptFooter: optionalText(300),
    }),
    defaults: {
      name: "My Spare Parts Shop",
      address: null,
      phone: null,
      email: null,
      businessRegistrationNo: null,
      receiptFooter: "Thank you for your business!",
    },
  },
  localization: {
    label: "Currency & time",
    schema: z.object({
      currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code, e.g. LKR"),
      timezone: z.string().refine((tz) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, "Unknown timezone"),
    }),
    defaults: { currency: "LKR", timezone: "Asia/Colombo" },
  },
  numbering: {
    label: "Document numbering",
    schema: z.object({
      salePrefix: prefix,
      purchasePrefix: prefix,
      salesReturnPrefix: prefix,
      purchaseReturnPrefix: prefix,
      customerReceiptPrefix: prefix,
      supplierPaymentPrefix: prefix,
      adjustmentPrefix: prefix,
      yearlyReset: z.boolean(),
      padding: z.number().int().min(4).max(10),
    }),
    defaults: {
      salePrefix: "INV",
      purchasePrefix: "PO",
      salesReturnPrefix: "SR",
      purchaseReturnPrefix: "PR",
      customerReceiptPrefix: "RCP",
      supplierPaymentPrefix: "SP",
      adjustmentPrefix: "ADJ",
      yearlyReset: true,
      padding: 6,
    },
  },
  inventory: {
    label: "Inventory",
    schema: z.object({
      defaultReorderLevel: z.number().int().min(0).max(100000),
    }),
    defaults: { defaultReorderLevel: 5 },
  },
  sales: {
    label: "Sales & credit",
    schema: z.object({
      /** Largest discount (line + share of the bill discount, % of the price) without sales.discount_override. */
      maxDiscountPercent: z.number().min(0).max(100),
      defaultCreditDays: z.number().int().min(0).max(365),
      /** Customer returns are accepted for this many days after the sale (0 = no limit). Managers may go beyond it. */
      returnWindowDays: z.number().int().min(0).max(3650).default(0),
      /** Credit hold: no new credit for a customer with overdue invoices, unless a manager overrides (CRD-08). */
      blockCreditWhenOverdue: z.boolean().default(true),
    }),
    defaults: { maxDiscountPercent: 10, defaultCreditDays: 30, returnWindowDays: 0, blockCreditWhenOverdue: true },
  },
  tax: {
    label: "Sales tax",
    schema: z.object({
      /** Off (default): no tax is charged and invoices don't show tax. */
      enabled: z.boolean(),
      /** On: selling prices already include tax (it is worked out of the price). Off: tax is added on top. */
      pricesIncludeTax: z.boolean(),
      /** VAT / tax registration number, printed on tax invoices. */
      registrationNumber: optionalText(60),
    }),
    defaults: { enabled: false, pricesIncludeTax: true, registrationNumber: null },
  },
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS)[K]["schema"]>;
export type AllSettings = { [K in SettingKey]: SettingValue<K> };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export function isSettingKey(value: string): value is SettingKey {
  return Object.prototype.hasOwnProperty.call(SETTINGS, value);
}
