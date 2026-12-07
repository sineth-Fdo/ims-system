import { z } from "zod";
import { activeStatusFilter, optionalEmail, optionalInt, optionalMoney, optionalPhone, optionalText, paginationQuery, requiredText } from "./common";

export const supplierInputSchema = z.object({
  name: requiredText(150, "Name"),
  contactPerson: optionalText(100),
  phone: optionalPhone,
  email: optionalEmail,
  address: optionalText(300),
  paymentTermsDays: optionalInt(0, 365),
  notes: optionalText(1000),
  isActive: z.boolean().default(true),
});
export type SupplierInput = z.infer<typeof supplierInputSchema>;
export type SupplierFormValues = z.input<typeof supplierInputSchema>;

export const customerInputSchema = z.object({
  name: requiredText(150, "Name"),
  phone: optionalPhone,
  email: optionalEmail,
  address: optionalText(300),
  /** Blank = no credit allowed (enforced from Phase 6). */
  creditLimit: optionalMoney,
  creditDays: optionalInt(0, 365),
  notes: optionalText(1000),
  isActive: z.boolean().default(true),
  /** Set after the user has seen and accepted the "phone already used" warning. */
  confirmDuplicatePhone: z.boolean().default(false),
});
export type CustomerInput = z.infer<typeof customerInputSchema>;
export type CustomerFormValues = z.input<typeof customerInputSchema>;

export const partyListQuery = paginationQuery.extend({ status: activeStatusFilter });
export type PartyListQuery = z.infer<typeof partyListQuery>;
