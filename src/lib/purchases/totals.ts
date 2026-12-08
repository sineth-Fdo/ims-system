import { dec, roundCost, roundMoney, type Decimal, type DecimalInput } from "@/lib/money";

/**
 * Purchase totals and landed cost (BUSINESS_RULES PUR-03, PUR-04). Pure, so the form can show
 * a live preview with exactly the numbers the server will store. The server always recomputes;
 * totals sent by a browser are never used.
 *
 *   line gross      = round(quantity × unitCost, 2)
 *   line total      = gross − line discount
 *   subtotal        = Σ line totals
 *   grand total     = subtotal − invoice discount + charges + tax
 *
 * Landed cost: what each line really cost once the bill's charges, tax and invoice discount are
 * shared out. They are allocated by line value (a line worth 10% of the subtotal carries 10% of
 * the transport). Allocation is done in cents with the largest-remainder method, so the landed
 * totals of the lines add up to the grand total exactly; a full return then credits exactly
 * what was charged. If every line is free (subtotal 0), the extras are shared by quantity.
 *
 *   landed unit cost = landed total / quantity (4 dp): the cost that goes into the average.
 */

export type TotalsLineInput = { quantity: DecimalInput; unitCost: DecimalInput; discount?: DecimalInput | null };
export type TotalsInput = {
  lines: TotalsLineInput[];
  charges?: { amount: DecimalInput }[];
  discountAmount?: DecimalInput | null;
  taxAmount?: DecimalInput | null;
};

export type LineTotals = {
  gross: Decimal;
  discount: Decimal;
  lineTotal: Decimal;
  landedTotal: Decimal;
  landedUnitCost: Decimal;
};

export type PurchaseTotals = {
  lines: LineTotals[];
  subtotal: Decimal;
  discountAmount: Decimal;
  chargesTotal: Decimal;
  taxAmount: Decimal;
  grandTotal: Decimal;
};

export type TotalsProblem =
  | { kind: "line_discount"; index: number }
  | { kind: "invoice_discount" };

const orZero = (v: DecimalInput | null | undefined) => (v === null || v === undefined || v === "" ? dec(0) : dec(v));

/** Problems that make a purchase impossible: a discount larger than what it discounts. */
export function purchaseTotalsProblems(input: TotalsInput): TotalsProblem[] {
  const problems: TotalsProblem[] = [];
  let subtotal = dec(0);
  input.lines.forEach((line, index) => {
    const gross = roundMoney(dec(line.quantity).times(dec(line.unitCost)));
    const discount = orZero(line.discount);
    if (discount.gt(gross)) problems.push({ kind: "line_discount", index });
    // A broken line counts as zero, so it doesn't also trigger a misleading invoice-discount error.
    subtotal = subtotal.plus(discount.gt(gross) ? dec(0) : gross.minus(discount));
  });
  const extras = (input.charges ?? []).reduce((s, c) => s.plus(orZero(c.amount)), dec(0)).plus(orZero(input.taxAmount));
  if (orZero(input.discountAmount).gt(subtotal.plus(extras))) problems.push({ kind: "invoice_discount" });
  return problems;
}

/** Throws if the input has a problem (see purchaseTotalsProblems); validate first. */
export function computePurchaseTotals(input: TotalsInput): PurchaseTotals {
  if (purchaseTotalsProblems(input).length) throw new Error("Purchase totals are not valid (a discount is larger than its amount)");

  const base = input.lines.map((line) => {
    const quantity = dec(line.quantity);
    const gross = roundMoney(quantity.times(dec(line.unitCost)));
    const discount = roundMoney(orZero(line.discount));
    return { quantity, gross, discount, lineTotal: gross.minus(discount) };
  });
  const subtotal = base.reduce((s, l) => s.plus(l.lineTotal), dec(0));
  const discountAmount = roundMoney(orZero(input.discountAmount));
  const chargesTotal = roundMoney((input.charges ?? []).reduce((s, c) => s.plus(orZero(c.amount)), dec(0)));
  const taxAmount = roundMoney(orZero(input.taxAmount));
  const grandTotal = subtotal.minus(discountAmount).plus(chargesTotal).plus(taxAmount);

  const weights = subtotal.gt(0) ? base.map((l) => l.lineTotal) : base.map((l) => l.quantity);
  const landed = allocateCents(grandTotal, weights);

  return {
    lines: base.map((l, i) => ({
      gross: l.gross,
      discount: l.discount,
      lineTotal: l.lineTotal,
      landedTotal: landed[i],
      landedUnitCost: l.quantity.gt(0) ? roundCost(landed[i].div(l.quantity)) : dec(0),
    })),
    subtotal,
    discountAmount,
    chargesTotal,
    taxAmount,
    grandTotal,
  };
}

/**
 * Split `total` (2 dp, ≥ 0) into parts proportional to `weights`, in whole cents, so the parts add
 * up to `total` exactly. Each part gets its floor; the cents left over go to the parts with the
 * largest remainders (ties: the earlier line).
 */
export function allocateCents(total: Decimal, weights: Decimal[]): Decimal[] {
  if (!weights.length) return [];
  const cents = total.times(100).toDecimalPlaces(0);
  const weightSum = weights.reduce((s, w) => s.plus(w), dec(0));
  if (weightSum.lte(0)) {
    // Nothing to weigh by: the whole amount sits on the first line.
    return weights.map((_, i) => (i === 0 ? total : dec(0)));
  }
  const exact = weights.map((w) => cents.times(w).div(weightSum));
  const floors = exact.map((e) => e.floor());
  let left = cents.minus(floors.reduce((s, f) => s.plus(f), dec(0))).toNumber();
  const order = exact
    .map((e, i) => ({ i, rem: e.minus(floors[i]) }))
    .sort((a, b) => (b.rem.cmp(a.rem) !== 0 ? b.rem.cmp(a.rem) : a.i - b.i));
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] = floors[i].plus(1);
    left--;
  }
  return floors.map((f) => f.div(100));
}

// ── Payment state (PUR-07) ──────────────────────────────────────────────────

export type PurchaseMoney = { grandTotal: DecimalInput; paidAmount: DecimalInput; returnedAmount: DecimalInput; refundedAmount: DecimalInput };

/** What is still owed on a received purchase: grand total − returns − (payments − refunds). */
export function purchaseDue(p: PurchaseMoney): Decimal {
  return dec(p.grandTotal).minus(dec(p.returnedAmount)).minus(dec(p.paidAmount)).plus(dec(p.refundedAmount));
}

/** Mirrors the database CHECK purchase_payment_status_derived for a received purchase. */
export function purchasePaymentStatus(p: PurchaseMoney): "UNPAID" | "PARTIALLY_PAID" | "PAID" {
  if (purchaseDue(p).lte(0)) return "PAID";
  return dec(p.paidAmount).minus(dec(p.refundedAmount)).gt(0) ? "PARTIALLY_PAID" : "UNPAID";
}
