import { Badge } from "@/components/ui/badge";
import { SALE_STATUS_INFO } from "@/lib/sales/labels";

export function SaleStatusBadge({ status }: { status: keyof typeof SALE_STATUS_INFO }) {
  const info = SALE_STATUS_INFO[status];
  return <Badge variant={info.variant}>{info.label}</Badge>;
}
