import type { AdjustmentType } from "@/lib/validations/inventory";
import { dec, type DecimalInput } from "@/lib/money";

/** Display text for stock adjustments and ledger rows. Shared by pages and the adjustment form. */
export const ADJUSTMENT_TYPE_INFO: Record<
  AdjustmentType,
  { label: string; description: string; quantityLabel: string; direction: "in" | "out" | "count" | "move"; from: "sellable" | "damaged" }
> = {
  OPENING: {
    label: "Opening stock",
    description: "Stock the shop already had before using this system. Only for products with no stock history.",
    quantityLabel: "Quantity",
    direction: "in",
    from: "sellable",
  },
  COUNT_CORRECTION: {
    label: "Stock count",
    description: "Enter what is actually on the shelf. The difference from the records is posted.",
    quantityLabel: "Counted",
    direction: "count",
    from: "sellable",
  },
  DAMAGE: {
    label: "Damaged",
    description: "Move broken or faulty items off the shop floor into damaged stock. They can't be sold from there.",
    quantityLabel: "Quantity damaged",
    direction: "move",
    from: "sellable",
  },
  MISSING: {
    label: "Missing / lost",
    description: "Stock that is gone (lost, stolen, used in the shop). Removed from the shop floor.",
    quantityLabel: "Quantity missing",
    direction: "out",
    from: "sellable",
  },
  FOUND: {
    label: "Found",
    description: "Stock found that was not on record. Added to the shop floor.",
    quantityLabel: "Quantity found",
    direction: "in",
    from: "sellable",
  },
  WRITE_OFF: {
    label: "Write-off",
    description: "Throw away damaged stock. Removed from damaged stock and counted as a loss.",
    quantityLabel: "Quantity written off",
    direction: "out",
    from: "damaged",
  },
};

export const ADJUSTMENT_TYPE_OPTIONS = (Object.keys(ADJUSTMENT_TYPE_INFO) as AdjustmentType[]).map((value) => ({
  value,
  label: ADJUSTMENT_TYPE_INFO[value].label,
}));

export const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  OPENING: "Opening stock",
  PURCHASE_RECEIPT: "Purchase received",
  SALE: "Sale",
  SALE_RETURN: "Customer return",
  PURCHASE_RETURN: "Returned to supplier",
  ADJUSTMENT_IN: "Adjustment in",
  ADJUSTMENT_OUT: "Adjustment out",
  DAMAGE_OUT: "Damaged (out)",
  DAMAGE_IN: "Damaged (in)",
  WRITE_OFF: "Write-off",
  SALE_VOID: "Sale voided",
  TRANSFER_OUT: "Transfer out",
  TRANSFER_IN: "Transfer in",
};

/** Movement types that exist today (transfers arrive with multi-location stock). */
export const ACTIVE_MOVEMENT_TYPES = [
  "OPENING",
  "PURCHASE_RECEIPT",
  "PURCHASE_RETURN",
  "SALE",
  "SALE_RETURN",
  "SALE_VOID",
  "ADJUSTMENT_IN",
  "ADJUSTMENT_OUT",
  "DAMAGE_OUT",
  "DAMAGE_IN",
  "WRITE_OFF",
] as const;

/** "12", "2.5": a quantity without trailing zeros. */
export function formatQty(value: DecimalInput): string {
  return dec(value).toString();
}

/** "+3", "−2" for signed changes. */
export function formatChange(value: DecimalInput): string {
  const d = dec(value);
  return d.isNegative() ? `−${d.abs().toString()}` : `+${d.toString()}`;
}
