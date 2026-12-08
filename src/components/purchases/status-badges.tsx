import { Badge } from "@/components/ui/badge";
import { PAYMENT_STATUS_INFO, PURCHASE_STATUS_INFO } from "@/lib/purchases/labels";

export function PurchaseStatusBadge({ status }: { status: keyof typeof PURCHASE_STATUS_INFO }) {
  const info = PURCHASE_STATUS_INFO[status];
  return <Badge variant={info.variant}>{info.label}</Badge>;
}

/** Payment state of a received purchase; overdue wins when the bill is past its due date. */
export function PaymentStatusBadge({ status, overdue = false }: { status: keyof typeof PAYMENT_STATUS_INFO; overdue?: boolean }) {
  if (overdue) return <Badge variant="destructive">Overdue</Badge>;
  const info = PAYMENT_STATUS_INFO[status];
  return <Badge variant={info.variant}>{info.label}</Badge>;
}
