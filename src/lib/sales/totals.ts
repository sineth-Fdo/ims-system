import { dec, roundMoney, type Decimal, type DecimalInput } from "@/lib/money";
import { allocateCents } from "@/lib/purchases/totals";

/**
 * Sale totals (BUSINESS_RULES SAL-01, SAL-05, SAL-10, SAL-11). Pure, so the till shows exactly the
 * numbers the server will store. The server always recomputes from the products' current prices;
 * what the browser shows is only a preview.
 *
 *   gross         = round(quantity × selling price, 2)
 *   line discount = typed by the cashier, ≤ gross
 *   bill discount = typed on the whole bill, shared across the lines by value (gross − line
 *                   discount) in whole cents (largest remainder), so the shares add up exactly
 *   net           = gross − line discount − bill share
 *   tax           = prices include tax: round(net × r / (100 + r), 2)   (worked out of the price)
 *                   prices exclude tax: round(net × r / 100, 2)         (added on top)
 *   line total    = net (+ tax when prices exclude it): what the customer pays for the line
 *   grand total   = Σ line totals = subtotal − discounts (+ tax when exclusive)
 *
 * Every line is rounded on its own and the bill is the sum of its lines (SAL-11), so a return of
 * a whole line refunds exactly what the line cost.
 */

export type SaleLineInput = {
  quantity: DecimalInput;
  unitPrice: DecimalInput;
  discount?: DecimalInput | null;
  /** Percent, 0 when tax is off. */
  taxRate?: DecimalInput | null;
};

export type SaleTotalsInput = {
  lines: SaleLineInput[];
  /** The discount on the whole bill. */
  discountAmount?: DecimalInput | null;
  pricesIncludeTax: boolean;
};

export type SaleLineTotals = {
  gross: Decimal;
  discount: Decimal;
  billDiscountShare: Decimal;
  /** After both discounts; tax included when prices include tax. */
  net: Decimal;
  taxRate: Decimal;
  taxAmount: Decimal;
  lineTotal: Decimal;
};

export type SaleTotals = {
  lines: SaleLineTotals[];
  subtotal: Decimal;
  discountAmount: Decimal;
  /** Line discounts + bill discount. */
  discountTotal: Decimal;
  taxTotal: Decimal;
  grandTotal: Decimal;
};

export type SaleTotalsProblem = { kind: "line_discount"; index: number } | { kind: "bill_discount" };

const orZero = (v: DecimalInput | null | undefined) => (v === null || v === undefined || v === "" ? dec(0) : dec(v));

/** Problems that make a sale impossible: a discount larger than what it discounts. */
export function saleTotalsProblems(input: SaleTotalsInput): SaleTotalsProblem[] {
  const problems: SaleTotalsProblem[] = [];
  let afterLineDiscounts = dec(0);
  input.lines.forEach((line, index) => {
    const gross = roundMoney(dec(line.quantity).times(dec(line.unitPrice)));
    const discount = orZero(line.discount);
    if (discount.gt(gross)) problems.push({ kind: "line_discount", index });
    // A broken line counts as zero, so it doesn't also trigger a bill-discount error.
    else afterLineDiscounts = afterLineDiscounts.plus(gross.minus(discount));
  });
  if (orZero(input.discountAmount).gt(afterLineDiscounts)) problems.push({ kind: "bill_discount" });
  return problems;
}

/** Tax contained in (inclusive) or added to (exclusive) a net amount, rounded half-up to the cent. */
export function lineTax(net: Decimal, rate: Decimal, pricesIncludeTax: boolean): Decimal {
  if (rate.lte(0) || net.lte(0)) return dec(0);
  return roundMoney(pricesIncludeTax ? net.times(rate).div(rate.plus(100)) : net.times(rate).div(100));
}

/** Throws if the input has a problem (see saleTotalsProblems); validate first. */
export function computeSaleTotals(input: SaleTotalsInput): SaleTotals {
  if (saleTotalsProblems(input).length) throw new Error("Sale totals are not valid (a discount is larger than its amount)");

  const base = input.lines.map((line) => {
    const gross = roundMoney(dec(line.quantity).times(dec(line.unitPrice)));
    const discount = roundMoney(orZero(line.discount));
    return { gross, discount, afterLine: gross.minus(discount), taxRate: orZero(line.taxRate) };
  });
  const discountAmount = roundMoney(orZero(input.discountAmount));
  const shares = discountAmount.gt(0) ? allocateCents(discountAmount, base.map((l) => l.afterLine)) : base.map(() => dec(0));

  const lines = base.map((l, i) => {
    const net = l.afterLine.minus(shares[i]);
    const taxAmount = lineTax(net, l.taxRate, input.pricesIncludeTax);
    return {
      gross: l.gross,
      discount: l.discount,
      billDiscountShare: shares[i],
      net,
      taxRate: l.taxRate,
      taxAmount,
      lineTotal: input.pricesIncludeTax ? net : net.plus(taxAmount),
    };
  });
  const sum = (pick: (l: SaleLineTotals) => Decimal) => lines.reduce((s, l) => s.plus(pick(l)), dec(0));
  return {
    lines,
    subtotal: sum((l) => l.gross),
    discountAmount,
    discountTotal: sum((l) => l.discount).plus(discountAmount),
    taxTotal: sum((l) => l.taxAmount),
    grandTotal: sum((l) => l.lineTotal),
  };
}

/**
 * Lines whose total discount is above the limit (SAL-05). A line's discount is its own discount
 * plus its share of the bill discount, as a percentage of its price (gross). The share is taken
 * exactly (not rounded to cents) and one cent of slack is allowed, so typing "10%" never trips a
 * 10% limit because of rounding.
 */
export function discountLimitViolations(input: SaleTotalsInput, maxPercent: number): number[] {
  const base = input.lines.map((line) => {
    const gross = roundMoney(dec(line.quantity).times(dec(line.unitPrice)));
    const discount = orZero(line.discount);
    return { gross, discount, afterLine: gross.minus(discount) };
  });
  const bill = orZero(input.discountAmount);
  const weight = base.reduce((s, l) => s.plus(l.afterLine), dec(0));
  const out: number[] = [];
  base.forEach((l, i) => {
    if (l.gross.lte(0)) return;
    const share = bill.gt(0) && weight.gt(0) ? bill.times(l.afterLine).div(weight) : dec(0);
    const allowed = l.gross.times(maxPercent).div(100).plus("0.01");
    if (l.discount.plus(share).gt(allowed)) out.push(i);
  });
  return out;
}

/** The discount percentage of a line (own discount + bill share) for display. */
export function effectiveDiscountPercent(line: Pick<SaleLineTotals, "gross" | "discount" | "billDiscountShare">): Decimal {
  if (line.gross.lte(0)) return dec(0);
  return line.discount.plus(line.billDiscountShare).times(100).div(line.gross).toDecimalPlaces(1);
}

/** A percentage typed by the cashier, as an amount of money: round(base × percent / 100, 2). */
export function percentOf(base: DecimalInput, percent: DecimalInput): Decimal {
  return roundMoney(dec(base).times(dec(percent)).div(100));
}

// ── Payment state (same rule as purchases, PUR-07) ──────────────────────────

export type SaleMoney = { grandTotal: DecimalInput; paidAmount: DecimalInput; returnedAmount: DecimalInput; refundedAmount: DecimalInput };

/** What the customer still owes: grand total − returns − (payments − refunds). */
export function saleDue(s: SaleMoney): Decimal {
  return dec(s.grandTotal).minus(dec(s.returnedAmount)).minus(dec(s.paidAmount)).plus(dec(s.refundedAmount));
}

/** Mirrors the database CHECK sale_payment_status_derived. */
export function salePaymentStatus(s: SaleMoney): "UNPAID" | "PARTIALLY_PAID" | "PAID" {
  if (saleDue(s).lte(0)) return "PAID";
  return dec(s.paidAmount).minus(dec(s.refundedAmount)).gt(0) ? "PARTIALLY_PAID" : "UNPAID";
}

// ── Returns (RET-01, RET-02) ────────────────────────────────────────────────

export type ReturnLineValue = { value: Decimal; tax: Decimal; cost: Decimal };

/**
 * What returning `quantity` units of a sale line is worth. Per unit it is what the customer paid
 * (the line total over the quantity, discounts and tax included), never today's price. Returning
 * everything that is left of a line gives back exactly what is left of its total, tax and cost,
 * so a line returned in parts refunds exactly what it cost, to the cent.
 */
export function returnLineValue(
  line: { quantity: DecimalInput; lineTotal: DecimalInput; taxAmount: DecimalInput; unitCost: DecimalInput; lineCost: DecimalInput },
  already: { quantity: DecimalInput; value: DecimalInput; tax: DecimalInput; cost: DecimalInput },
  quantity: DecimalInput,
): ReturnLineValue {
  const q = dec(quantity);
  const sold = dec(line.quantity);
  const remaining = sold.minus(dec(already.quantity));
  const valueLeft = dec(line.lineTotal).minus(dec(already.value));
  const taxLeft = dec(line.taxAmount).minus(dec(already.tax));
  const costLeft = dec(line.lineCost).minus(dec(already.cost));
  if (q.eq(remaining)) return { value: valueLeft, tax: taxLeft, cost: costLeft };
  const capped = (x: Decimal, cap: Decimal) => (x.gt(cap) ? cap : x);
  return {
    value: capped(roundMoney(q.times(dec(line.lineTotal)).div(sold)), valueLeft),
    tax: capped(roundMoney(q.times(dec(line.taxAmount)).div(sold)), taxLeft),
    cost: capped(roundMoney(q.times(dec(line.unitCost))), costLeft),
  };
}
