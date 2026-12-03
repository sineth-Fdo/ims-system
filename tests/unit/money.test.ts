import { describe, expect, it } from "vitest";
import { dec, formatAmount, formatMoney, roundCost, roundMoney, sumMoney } from "@/lib/money";

describe("money arithmetic", () => {
  it("avoids binary floating point errors", () => {
    expect(0.1 + 0.2).not.toBe(0.3); // why we never use number for money
    expect(sumMoney(["0.1", "0.2"]).toString()).toBe("0.3");
  });

  it("rounds half-up to 2 decimals (where floats get 2.675 wrong)", () => {
    expect((2.675).toFixed(2)).toBe("2.67"); // float representation issue
    expect(roundMoney("2.675").toFixed(2)).toBe("2.68");
    expect(roundMoney("2.674").toFixed(2)).toBe("2.67");
    expect(roundMoney("-2.675").toFixed(2)).toBe("-2.68");
  });

  it("rounds unit costs to 4 decimals", () => {
    expect(roundCost("123.456789").toString()).toBe("123.4568");
  });

  it("keeps precision for large quantity × cost products", () => {
    const product = dec("999999999.999").times("9999999999.9999");
    expect(product.toFixed(7)).toBe("9999999999989900000.0000001"); // exact; default 20-digit precision would lose the tail
  });

  it("accepts Prisma-style Decimal objects via toString()", () => {
    const prismaLike = { toString: () => "150.50" };
    expect(dec(prismaLike).plus(1).toFixed(2)).toBe("151.50");
  });

  it("formats amounts with thousands separators", () => {
    expect(formatAmount("1234567.5")).toBe("1,234,567.50");
    expect(formatAmount("-50000")).toBe("-50,000.00");
    expect(formatAmount(0)).toBe("0.00");
    expect(formatMoney("30000")).toBe("LKR 30,000.00");
  });
});
