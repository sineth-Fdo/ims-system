import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { formatChange, formatQty, MOVEMENT_TYPE_LABELS } from "@/lib/inventory/labels";
import type { MovementRow } from "@/services/inventory.service";

/** Ledger rows: the global movements page and a product's stock card. */
export function MovementsTable({
  rows,
  timezone,
  showCost,
  showProduct = true,
}: {
  rows: MovementRow[];
  timezone: string;
  showCost: boolean;
  showProduct?: boolean;
}) {
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Date</TableHead>
            {showProduct && <TableHead>Product</TableHead>}
            <TableHead>Movement</TableHead>
            <TableHead className="hidden md:table-cell">Location</TableHead>
            <TableHead className="text-right">Change</TableHead>
            <TableHead className="text-right">Balance</TableHead>
            {showCost && <TableHead className="hidden text-right lg:table-cell">Unit cost</TableHead>}
            {showCost && <TableHead className="hidden text-right lg:table-cell">Value</TableHead>}
            <TableHead className="hidden xl:table-cell">By</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((m) => {
            const negative = m.quantityChange.isNegative();
            return (
              <TableRow key={m.id.toString()}>
                <TableCell className="whitespace-nowrap text-sm">{formatDateTime(m.createdAt, timezone)}</TableCell>
                {showProduct && (
                  <TableCell>
                    <Link href={`/products/${m.product.id}?tab=stock`} className="font-medium hover:underline">
                      {m.product.name}
                    </Link>
                    <div className="font-mono text-xs text-muted-foreground">{m.product.sku}</div>
                  </TableCell>
                )}
                <TableCell>
                  <Badge variant={negative ? "secondary" : "outline"}>{MOVEMENT_TYPE_LABELS[m.type] ?? m.type}</Badge>
                  {m.adjustment && (
                    <div className="mt-1 text-xs">
                      <Link href={`/inventory/adjustments/${m.adjustment.id}`} className="font-mono text-muted-foreground hover:underline">
                        {m.adjustment.adjustmentNumber}
                      </Link>
                    </div>
                  )}
                  {m.reason && <div className="mt-1 max-w-64 truncate text-xs text-muted-foreground" title={m.reason}>{m.reason}</div>}
                </TableCell>
                <TableCell className="hidden md:table-cell">{m.location.name}</TableCell>
                <TableCell className={`text-right font-medium tabular-nums ${negative ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"}`}>
                  {formatChange(m.quantityChange)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatQty(m.quantityAfter)} <span className="text-xs text-muted-foreground">{m.product.unit}</span>
                </TableCell>
                {showCost && <TableCell className="hidden text-right tabular-nums lg:table-cell">{m.unitCost ? formatAmount(m.unitCost) : "—"}</TableCell>}
                {showCost && <TableCell className="hidden text-right tabular-nums lg:table-cell">{m.totalCost ? formatAmount(m.totalCost) : "—"}</TableCell>}
                <TableCell className="hidden text-sm xl:table-cell">{m.createdBy.fullName}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
