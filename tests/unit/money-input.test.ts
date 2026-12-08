import { describe, expect, it } from "vitest";
import { caretAfter, cleanAmountInput, displayAmountText, groupAmountText, significantChars } from "@/lib/money-input";
import { money } from "@/lib/validations/common";
import { unitCost } from "@/lib/validations/inventory";

describe("amount boxes", () => {
  it("keeps the plain value while typing", () => {
    expect(cleanAmountInput("1,234")).toBe("1234");
    expect(cleanAmountInput("12,3456")).toBe("123456");
    expect(cleanAmountInput("1234.567")).toBe("1234.56"); // at most 2 decimals
    expect(cleanAmountInput("1.2.3")).toBe("1.23");
    expect(cleanAmountInput("abc12x")).toBe("12");
    expect(cleanAmountInput("007")).toBe("7");
    expect(cleanAmountInput(".5")).toBe("0.5");
    expect(cleanAmountInput("12.")).toBe("12.");
    expect(cleanAmountInput("")).toBe("");
    expect(cleanAmountInput("1234567890123456")).toBe("123456789012"); // 12 whole digits at most
  });

  it("keeps a percentage only where allowed", () => {
    expect(cleanAmountInput("5%", { allowPercent: true })).toBe("5%");
    expect(cleanAmountInput("12.5 %", { allowPercent: true })).toBe("12.5%");
    expect(cleanAmountInput("5%")).toBe("5");
  });

  it("adds commas as you type and two decimals when you leave the box", () => {
    expect(groupAmountText("1234567.5")).toBe("1,234,567.5");
    expect(groupAmountText("1234.")).toBe("1,234.");
    expect(groupAmountText("5%")).toBe("5%");
    expect(displayAmountText("1234567.5")).toBe("1,234,567.50");
    expect(displayAmountText("1500")).toBe("1,500.00");
    expect(displayAmountText("12.")).toBe("12.00");
    expect(displayAmountText("0")).toBe("0.00");
    expect(displayAmountText("")).toBe("");
    expect(displayAmountText(null)).toBe("");
    expect(displayAmountText("5%")).toBe("5%");
  });

  it("keeps the caret after the same digits when commas move", () => {
    // Typing the 4th digit of "123|" → "1,234|"
    expect(caretAfter("1,234", significantChars("1234"))).toBe(5);
    // Caret after "12" in "1,2|34" stays after the 2
    expect(caretAfter("1,234", 2)).toBe(3);
    expect(caretAfter("1,234", 0)).toBe(0);
  });

  it("accepts commas on the server and stores the plain amount", () => {
    expect(money.parse("1,250.50")).toBe("1250.50");
    expect(unitCost.parse("12,345.6789")).toBe("12345.6789");
    expect(money.safeParse("1,250.505").success).toBe(false);
    expect(money.safeParse("abc").success).toBe(false);
  });
});
