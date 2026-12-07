import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { classifyDbError, withDbRetry } from "@/lib/db-errors";
import { sniffImageType } from "@/lib/storage/sniff";
import { isUpstreamUnavailable } from "@/lib/supabase/fetch-timeout";
import { adjustmentInputSchema } from "@/lib/validations/inventory";

const known = (code: string, meta?: Record<string, unknown>) => new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "7", meta });
const adapter = (cause: Record<string, unknown>) => known("P2010", { driverAdapterError: { cause } });

describe("image content check (magic bytes)", () => {
  const bytes = (...b: number[]) => Uint8Array.from(b);
  const text = (s: string) => new TextEncoder().encode(s);

  it("recognises JPEG and WebP", () => {
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10))).toBe("image/jpeg");
    expect(sniffImageType(text("RIFF\x24\x00\x00\x00WEBPVP8 "))).toBe("image/webp");
  });

  it("rejects everything else, including look-alikes", () => {
    expect(sniffImageType(text("<html><script>"))).toBeNull();
    expect(sniffImageType(text("<svg xmlns="))).toBeNull();
    expect(sniffImageType(text("RIFF\x24\x00\x00\x00WAVEfmt "))).toBeNull(); // a RIFF audio file
    expect(sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47))).toBeNull(); // PNG is never stored
    expect(sniffImageType(bytes(0xff, 0xd8))).toBeNull(); // truncated
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});

describe("database error classification", () => {
  it("treats unreachable databases, full pools and timeouts as temporarily unavailable", () => {
    expect(classifyDbError(known("P1001"))).toBe("unavailable");
    expect(classifyDbError(known("P2024"))).toBe("unavailable");
    expect(classifyDbError(adapter({ kind: "DatabaseNotReachable" }))).toBe("unavailable");
    expect(classifyDbError(adapter({ kind: "postgres", originalCode: "53300" }))).toBe("unavailable");
    expect(classifyDbError(new Error("timeout exceeded when trying to connect"))).toBe("unavailable");
    expect(classifyDbError(new Prisma.PrismaClientKnownRequestError("Transaction API error: Unable to start a transaction in the given time.", { code: "P2028", clientVersion: "7" }))).toBe("unavailable");
  });

  it("recognises deadlocks / serialization failures and the negative-stock CHECK", () => {
    expect(classifyDbError(adapter({ kind: "TransactionWriteConflict", originalCode: "40P01" }))).toBe("write_conflict");
    expect(classifyDbError(known("P2034"))).toBe("write_conflict");
    expect(
      classifyDbError(adapter({ kind: "postgres", originalCode: "23514", originalMessage: 'violates check constraint "inventory_level_quantity_non_negative"' })),
    ).toBe("negative_stock");
  });

  it("leaves ordinary errors alone", () => {
    expect(classifyDbError(known("P2002"))).toBeNull();
    expect(classifyDbError(adapter({ kind: "postgres", originalCode: "23514", originalMessage: "product_sku_format" }))).toBeNull();
    expect(classifyDbError(new Error("boom"))).toBeNull();
    expect(classifyDbError("nope")).toBeNull();
  });
});

describe("withDbRetry", () => {
  it("retries transient failures and then succeeds", async () => {
    const fn = vi.fn().mockRejectedValueOnce(known("P1001")).mockRejectedValueOnce(adapter({ kind: "TransactionWriteConflict" })).mockResolvedValue("ok");
    await expect(withDbRetry(fn, { baseDelayMs: 1 })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("never retries other errors, and gives up after the attempt limit", async () => {
    const rule = vi.fn().mockRejectedValue(known("P2002"));
    await expect(withDbRetry(rule, { baseDelayMs: 1 })).rejects.toMatchObject({ code: "P2002" });
    expect(rule).toHaveBeenCalledTimes(1);

    const down = vi.fn().mockRejectedValue(known("P1001"));
    await expect(withDbRetry(down, { attempts: 3, baseDelayMs: 1 })).rejects.toMatchObject({ code: "P1001" });
    expect(down).toHaveBeenCalledTimes(3);

    const conflict = vi.fn().mockRejectedValue(known("P2034"));
    await expect(withDbRetry(conflict, { retryOn: ["unavailable"], baseDelayMs: 1 })).rejects.toBeTruthy();
    expect(conflict).toHaveBeenCalledTimes(1); // reads retry only on "unavailable"
  });
});

describe("upstream (Supabase) failures", () => {
  it("detects timeouts and network errors, including wrapped ones", () => {
    expect(isUpstreamUnavailable(new DOMException("The operation timed out.", "TimeoutError"))).toBe(true);
    expect(isUpstreamUnavailable({ name: "StorageUnknownError", message: "x", originalError: new TypeError("fetch failed") })).toBe(true);
    expect(isUpstreamUnavailable({ name: "StorageApiError", message: "Object not found" })).toBe(false);
    expect(isUpstreamUnavailable(null)).toBe(false);
  });
});

describe("adjustment input", () => {
  const base = { type: "MISSING", reason: "Shelf check", idempotencyKey: crypto.randomUUID() };
  const id = () => crypto.randomUUID();

  it("accepts a valid adjustment and keeps quantities and costs as strings", () => {
    const parsed = adjustmentInputSchema.parse({ ...base, type: "FOUND", lines: [{ productId: id(), quantity: "2.5", unitCost: "125.1234" }] });
    expect(parsed.lines[0]).toMatchObject({ quantity: "2.5", unitCost: "125.1234", reason: null });
  });

  it("requires a reason, at least one line, positive quantities and no duplicate products", () => {
    const p = id();
    const result = adjustmentInputSchema.safeParse({
      ...base,
      reason: " ",
      lines: [
        { productId: p, quantity: "0" },
        { productId: p, quantity: "1" },
      ],
    });
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["reason", "lines.0.quantity", "lines.1.productId"]));
    expect(adjustmentInputSchema.safeParse({ ...base, lines: [] }).success).toBe(false);
  });

  it("a stock count may record zero on the shelf", () => {
    expect(adjustmentInputSchema.safeParse({ ...base, type: "COUNT_CORRECTION", lines: [{ productId: id(), quantity: "0" }] }).success).toBe(true);
  });

  it("rejects negative or over-precise numbers", () => {
    const bad = (quantity: string, unitCost?: string) =>
      adjustmentInputSchema.safeParse({ ...base, type: "FOUND", lines: [{ productId: id(), quantity, unitCost }] }).success;
    expect(bad("-1")).toBe(false);
    expect(bad("1.2345")).toBe(false);
    expect(bad("1", "10.12345")).toBe(false);
    expect(bad("1", "-5")).toBe(false);
  });
});
