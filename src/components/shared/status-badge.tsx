import { Badge } from "@/components/ui/badge";

export function ActiveBadge({ active, inactiveLabel = "Inactive" }: { active: boolean; inactiveLabel?: string }) {
  return <Badge variant={active ? "outline" : "secondary"}>{active ? "Active" : inactiveLabel}</Badge>;
}

export function ProductStatusBadge({ status, archivedAt }: { status: "ACTIVE" | "INACTIVE"; archivedAt: Date | string | null }) {
  if (archivedAt) return <Badge variant="destructive">Archived</Badge>;
  return <ActiveBadge active={status === "ACTIVE"} />;
}

/** Stock status of a product on the shop floor (BUSINESS_RULES STK-08). */
export function StockStatusBadge({ status }: { status: "out" | "low" | "ok" }) {
  if (status === "out") return <Badge variant="destructive">Out of stock</Badge>;
  if (status === "low") return <Badge className="bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">Low stock</Badge>;
  return <Badge variant="outline">In stock</Badge>;
}
