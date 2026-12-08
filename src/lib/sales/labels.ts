/** Display text for sales and customer returns. */

type Variant = "default" | "secondary" | "outline" | "destructive";

export const SALE_STATUS_INFO: Record<"COMPLETED" | "VOIDED", { label: string; variant: Variant }> = {
  COMPLETED: { label: "Completed", variant: "default" },
  VOIDED: { label: "Voided", variant: "destructive" },
};

export const SALE_STATUS_OPTIONS = Object.entries(SALE_STATUS_INFO).map(([value, i]) => ({ value, label: i.label }));

export const RETURN_CONDITION_INFO: Record<"SELLABLE" | "DAMAGED", { label: string; description: string }> = {
  SELLABLE: { label: "Back on the shelf", description: "Unused and resellable" },
  DAMAGED: { label: "Damaged", description: "Kept aside in damaged stock" },
};

/** The customer a sale was made to, for lists and documents. */
export function saleCustomerName(sale: { customer: { name: string } | null; walkInName: string | null }) {
  return sale.customer?.name ?? sale.walkInName ?? "Walk-in customer";
}

/** The customer account statement (+ the customer owes more, − less). */
export const CUSTOMER_LEDGER_LABELS: Record<string, string> = {
  OPENING_BALANCE: "Opening balance",
  OPENING_BALANCE_VOID: "Opening balance voided",
  SALE: "Sale",
  SALE_PAYMENT: "Paid at the till",
  SALE_VOID: "Sale voided",
  SALE_VOID_REFUND: "Money given back (void)",
  PAYMENT: "Payment received",
  PAYMENT_VOID: "Payment voided",
  RETURN: "Goods returned",
  REFUND: "Refund paid",
};

export const CUSTOMER_PAYMENT_STATUS_OPTIONS = [
  { value: "POSTED", label: "Recorded" },
  { value: "VOIDED", label: "Voided" },
];
