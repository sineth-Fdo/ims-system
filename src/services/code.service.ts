import "server-only";
import type { Db } from "@/lib/prisma";
import { takeNextSequenceValue } from "@/repositories/sequence.repository";

/**
 * Generated record codes. Numbers come from the same atomic sequence table as document numbers,
 * so two people creating records at the same moment never get the same code.
 */
const pad = (n: number, width: number) => String(n).padStart(width, "0");

export async function nextSupplierCode(db: Db): Promise<string> {
  return `SUP-${pad(await takeNextSequenceValue(db, "supplier_code", "ALL"), 4)}`;
}

export async function nextCustomerCode(db: Db): Promise<string> {
  return `CUS-${pad(await takeNextSequenceValue(db, "customer_code", "ALL"), 4)}`;
}

/**
 * A free SKU such as P-000123. Staff may also type their own SKUs, so a generated one could
 * already be taken; in that case take the next number.
 */
export async function generateSku(db: Db): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const sku = `P-${pad(await takeNextSequenceValue(db, "product_sku", "ALL"), 6)}`;
    const taken = await db.product.findUnique({ where: { sku }, select: { id: true } });
    if (!taken) return sku;
  }
  throw new Error("Could not find a free SKU after 100 attempts");
}
