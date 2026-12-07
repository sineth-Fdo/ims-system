import Link from "next/link";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StockStatusBadge } from "@/components/shared/status-badge";
import { formatAmount, formatMoney } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import type { getProductStock, listMovements } from "@/services/inventory.service";
import { MovementsTable } from "./movements-table";

/** Product page "Stock" tab: quantity per location and the latest movements (the stock card). */
export function ProductStockPanel({
  productId,
  unit,
  stock,
  movements,
  timezone,
  currency,
  showCost,
  actions,
}: {
  productId: string;
  unit: string;
  stock: Awaited<ReturnType<typeof getProductStock>>;
  movements: Awaited<ReturnType<typeof listMovements>>;
  timezone: string;
  currency: string;
  showCost: boolean;
  actions?: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Stock <StockStatusBadge status={stock.status} />
          </CardTitle>
          <CardDescription>Only the sellable location counts towards what can be sold.</CardDescription>
          {actions && <CardAction className="flex flex-wrap gap-2">{actions}</CardAction>}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Location</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                {showCost && <TableHead className="text-right">Average cost</TableHead>}
                {showCost && <TableHead className="text-right">Value</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {stock.levels.map((l) => (
                <TableRow key={l.locationId}>
                  <TableCell>
                    {l.locationName}
                    {l.locationType === "SELLABLE" && <span className="text-xs text-muted-foreground"> · sellable</span>}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatQty(l.quantity)} <span className="text-xs font-normal text-muted-foreground">{unit}</span>
                  </TableCell>
                  {showCost && <TableCell className="text-right tabular-nums">{l.averageCost ? formatAmount(l.averageCost) : "—"}</TableCell>}
                  {showCost && <TableCell className="text-right tabular-nums">{l.value ? formatMoney(l.value, currency) : "—"}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div>
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h2 className="font-medium">Stock history</h2>
          {movements.total > movements.rows.length && (
            <Link href={`/inventory/movements?productId=${productId}`} className="text-sm hover:underline">
              View all {movements.total} movements
            </Link>
          )}
        </div>
        {movements.rows.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No stock movements yet.</p>
        ) : (
          <MovementsTable rows={movements.rows} timezone={timezone} showCost={showCost} showProduct={false} />
        )}
      </div>
    </div>
  );
}
