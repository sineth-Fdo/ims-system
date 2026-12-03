import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { takeNextSequenceValue } from "@/repositories/sequence.repository";
import { nextDocumentNumber } from "@/services/document-number.service";
import { uniq } from "./helpers";

describe("document number sequences", () => {
  it("50 concurrent allocations get 50 distinct, gap-free numbers", async () => {
    const key = `TEST_${uniq()}`;
    const values = await Promise.all(
      Array.from({ length: 50 }, () => prisma.$transaction((tx) => takeNextSequenceValue(tx, key, "2026"))),
    );
    expect([...values].sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it("a rolled-back transaction does not consume a number", async () => {
    const key = `TEST_${uniq()}`;
    await prisma.$transaction((tx) => takeNextSequenceValue(tx, key, "ALL"));
    await expect(
      prisma.$transaction(async (tx) => {
        await takeNextSequenceValue(tx, key, "ALL");
        throw new Error("sale failed");
      }),
    ).rejects.toThrow("sale failed");
    expect(await prisma.$transaction((tx) => takeNextSequenceValue(tx, key, "ALL"))).toBe(2);
  });

  it("formats numbers from settings with the local year", async () => {
    const at = new Date("2026-12-31T18:30:00Z"); // already 2027 in Asia/Colombo
    const first = await prisma.$transaction((tx) => nextDocumentNumber(tx, "SALE", at));
    const second = await prisma.$transaction((tx) => nextDocumentNumber(tx, "SALE", at));
    expect(first).toMatch(/^INV-2027-\d{6}$/);
    expect(Number(second.slice(-6))).toBe(Number(first.slice(-6)) + 1);
  });
});
