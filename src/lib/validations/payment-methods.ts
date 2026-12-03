import { z } from "zod";
import { PaymentMethodKind } from "@/generated/prisma/enums";
import { requiredText } from "./common";

export const paymentMethodInputSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_]{2,20}$/, "2–20 characters: letters, digits or _"),
  name: requiredText(60, "Name"),
  kind: z.enum(PaymentMethodKind),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  isActive: z.boolean().default(true),
});
export type PaymentMethodInput = z.infer<typeof paymentMethodInputSchema>;
