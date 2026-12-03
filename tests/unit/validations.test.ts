import { describe, expect, it } from "vitest";
import { createUserSchema } from "@/lib/validations/users";
import { newPasswordSchema } from "@/lib/validations/auth";
import { paymentMethodInputSchema } from "@/lib/validations/payment-methods";
import { SETTINGS, SETTING_KEYS } from "@/lib/settings/definitions";
import { formatDocumentNumber } from "@/lib/document-number-format";

const validUser = {
  fullName: "  Nimal Perera ",
  email: " Nimal@Shop.LK ",
  phone: "",
  roleId: "7b0c2a52-0c9e-4f43-9d6e-0d5c3c1d2a11",
  password: "secret123",
};

describe("user validation", () => {
  it("normalizes input: trims names, lowercases email, empty phone becomes null", () => {
    const parsed = createUserSchema.parse(validUser);
    expect(parsed.fullName).toBe("Nimal Perera");
    expect(parsed.email).toBe("nimal@shop.lk");
    expect(parsed.phone).toBeNull();
  });

  it("enforces the password policy (8+ chars, letters and digits)", () => {
    for (const password of ["short1", "allletters", "12345678"]) {
      expect(createUserSchema.safeParse({ ...validUser, password }).success, password).toBe(false);
    }
  });

  it("rejects malformed phone numbers and ids", () => {
    expect(createUserSchema.safeParse({ ...validUser, phone: "call me" }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...validUser, roleId: "owner" }).success).toBe(false);
  });

  it("requires matching password confirmation", () => {
    const r = newPasswordSchema.safeParse({ password: "secret123", confirmPassword: "secret124" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["confirmPassword"]);
  });
});

describe("settings definitions", () => {
  it("every default value satisfies its own schema", () => {
    for (const key of SETTING_KEYS) {
      expect(SETTINGS[key].schema.safeParse(SETTINGS[key].defaults).success, key).toBe(true);
    }
  });

  it("defaults match the agreed business defaults (LKR, Asia/Colombo, 10% discount)", () => {
    expect(SETTINGS.localization.defaults).toEqual({ currency: "LKR", timezone: "Asia/Colombo" });
    expect(SETTINGS.sales.defaults.maxDiscountPercent).toBe(10);
  });

  it("rejects an unknown timezone and bad prefixes", () => {
    expect(SETTINGS.localization.schema.safeParse({ currency: "LKR", timezone: "Mars/Base" }).success).toBe(false);
    expect(SETTINGS.numbering.schema.safeParse({ ...SETTINGS.numbering.defaults, salePrefix: "INV-1" }).success).toBe(false);
  });

  it("payment method codes are normalized to uppercase", () => {
    expect(paymentMethodInputSchema.parse({ code: "ezcash", name: "eZ Cash", kind: "OTHER" }).code).toBe("EZCASH");
  });
});

describe("document number format", () => {
  it("pads and includes the period when numbering resets yearly", () => {
    expect(formatDocumentNumber("INV", "2026", 123, 6)).toBe("INV-2026-000123");
    expect(formatDocumentNumber("PO", null, 7, 4)).toBe("PO-0007");
  });
});
