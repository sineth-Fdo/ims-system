/** Display text for purchases, supplier payments and the supplier account. */

type Variant = "default" | "secondary" | "outline" | "destructive";

export const PURCHASE_STATUS_INFO: Record<"DRAFT" | "RECEIVED" | "CANCELLED", { label: string; variant: Variant }> = {
  DRAFT: { label: "Draft", variant: "secondary" },
  RECEIVED: { label: "Received", variant: "default" },
  CANCELLED: { label: "Cancelled", variant: "outline" },
};

export const PAYMENT_STATUS_INFO: Record<"UNPAID" | "PARTIALLY_PAID" | "PAID", { label: string; variant: Variant }> = {
  UNPAID: { label: "Unpaid", variant: "outline" },
  PARTIALLY_PAID: { label: "Part paid", variant: "secondary" },
  PAID: { label: "Paid", variant: "default" },
};

export const PURCHASE_STATUS_OPTIONS = Object.entries(PURCHASE_STATUS_INFO).map(([value, i]) => ({ value, label: i.label }));
export const PAYMENT_FILTER_OPTIONS = [
  ...Object.entries(PAYMENT_STATUS_INFO).map(([value, i]) => ({ value, label: i.label })),
  { value: "OVERDUE", label: "Overdue" },
];

export const SUPPLIER_LEDGER_LABELS: Record<string, string> = {
  OPENING_BALANCE: "Opening balance",
  OPENING_BALANCE_VOID: "Opening balance voided",
  PURCHASE: "Purchase",
  PAYMENT: "Payment",
  PAYMENT_VOID: "Payment voided",
  RETURN: "Return to supplier",
  REFUND: "Refund received",
};
