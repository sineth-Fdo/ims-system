import { dec, maxDecimal, type Decimal, type DecimalInput } from "@/lib/money";
import { addDays } from "@/lib/dates";

/**
 * Credit rules for selling on account (BUSINESS_RULES CRD-03, CRD-05, CRD-08). Pure, so the till
 * can show the same answer the server will give; the server re-checks under the customer lock.
 */

export type CreditProblem =
  /** The customer has no credit limit: credit isn't allowed at all (set a limit on the customer first). */
  | { code: "NO_CREDIT_ACCOUNT"; overridable: false }
  /** Balance + this sale's unpaid part would go over the limit. */
  | { code: "CREDIT_LIMIT_EXCEEDED"; overridable: true; limit: Decimal; balanceAfter: Decimal; over: Decimal }
  /** Invoices are past their due date (credit hold, setting sales.blockCreditWhenOverdue). */
  | { code: "CUSTOMER_OVERDUE"; overridable: true; overdue: Decimal };

export type CreditStanding = {
  /** null = no credit allowed. */
  creditLimit: DecimalInput | null;
  /** What the customer owes now (Σ ledger). */
  balance: DecimalInput;
  /** Part of the balance past its due date. */
  overdue: DecimalInput;
};

/** What the customer can still take on credit (0 when none; null when they have no credit account). */
export function availableCredit(s: Pick<CreditStanding, "creditLimit" | "balance">): Decimal | null {
  if (s.creditLimit === null) return null;
  return maxDecimal(dec(s.creditLimit).minus(dec(s.balance)), dec(0));
}

/** Why `amount` can't go on the customer's account (empty = it can). */
export function creditProblems(s: CreditStanding, amount: DecimalInput, options: { blockWhenOverdue: boolean }): CreditProblem[] {
  const unpaid = dec(amount);
  if (unpaid.lte(0)) return [];
  if (s.creditLimit === null) return [{ code: "NO_CREDIT_ACCOUNT", overridable: false }];
  const problems: CreditProblem[] = [];
  const limit = dec(s.creditLimit);
  const balanceAfter = dec(s.balance).plus(unpaid);
  if (balanceAfter.gt(limit)) problems.push({ code: "CREDIT_LIMIT_EXCEEDED", overridable: true, limit, balanceAfter, over: balanceAfter.minus(limit) });
  if (options.blockWhenOverdue && dec(s.overdue).gt(0)) problems.push({ code: "CUSTOMER_OVERDUE", overridable: true, overdue: dec(s.overdue) });
  return problems;
}

/** CRD-05: the day a credit sale made on `saleDate` (shop calendar, YYYY-MM-DD) is due. */
export function creditDueDate(saleDate: string, customerCreditDays: number | null, defaultCreditDays: number): string {
  return addDays(saleDate, customerCreditDays ?? defaultCreditDays);
}

/** Days an invoice is past its due date on `today` (≤ 0 = not yet due). Both YYYY-MM-DD. */
export function daysOverdue(dueDate: string, today: string): number {
  const toUtc = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, day);
  };
  return Math.round((toUtc(today) - toUtc(dueDate)) / 86_400_000);
}

/** The ageing bucket of an open amount (receivables report). */
export function ageingBucket(dueDate: string, today: string): "current" | "d1_30" | "d31_60" | "d61_90" | "d90_plus" {
  const days = daysOverdue(dueDate, today);
  if (days <= 0) return "current";
  if (days <= 30) return "d1_30";
  if (days <= 60) return "d31_60";
  if (days <= 90) return "d61_90";
  return "d90_plus";
}

export const AGEING_LABELS = {
  current: "Not yet due",
  d1_30: "1–30 days",
  d31_60: "31–60 days",
  d61_90: "61–90 days",
  d90_plus: "Over 90 days",
} as const;
