import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateTime } from "@/lib/dates";
import { formatAmount, formatMoney } from "@/lib/money";
import { ADJUSTMENT_TYPE_INFO, formatChange, formatQty } from "@/lib/inventory/labels";
import { uuid } from "@/lib/validations/common";
import { getAdjustment } from "@/services/stock-adjustment.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Stock adjustment" };

export default async function AdjustmentPage({ params }: PageProps<"/inventory/adjustments/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "inventory.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [adjustment, localization] = await Promise.all([
    getAdjustment(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("localization"),
  ]);
  const info = ADJUSTMENT_TYPE_INFO[adjustment.type];
  const showCost = can(user, "products.view_cost");
  const isCount = adjustment.type === "COUNT_CORRECTION";

  return (
    <>
      <PageHeader title={adjustment.adjustmentNumber} description={`${info.label} · posted ${formatDateTime(adjustment.postedAt, localization.timezone)}`} />
      <Card className="mb-6">
        <CardContent>
          <DetailList
            items={[
              { label: "Type", value: <Badge variant="outline">{info.label}</Badge> },
              {
                label: "Location",
                value: adjustment.toLocation ? `${adjustment.location.name} → ${adjustment.toLocation.name}` : adjustment.location.name,
              },
              { label: "Reason", value: adjustment.reason },
              { label: "Notes", value: adjustment.notes },
              { label: "Posted by", value: adjustment.createdBy.fullName },
              ...(showCost && adjustment.totalCost !== null
                ? [{ label: "Value of the change", value: formatMoney(adjustment.totalCost, localization.currency) }]
                : []),
            ]}
          />
        </CardContent>
      </Card>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead className="text-right">On record</TableHead>
              {isCount && <TableHead className="text-right">Counted</TableHead>}
              <TableHead className="text-right">Change</TableHead>
              {showCost && <TableHead className="hidden text-right md:table-cell">Unit cost</TableHead>}
              {showCost && <TableHead className="hidden text-right md:table-cell">Value</TableHead>}
              <TableHead className="hidden lg:table-cell">Note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {adjustment.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <Link href={`/products/${item.product.id}?tab=stock`} className="font-medium hover:underline">
                    {item.product.name}
                  </Link>
                  <div className="font-mono text-xs text-muted-foreground">{item.product.sku}</div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatQty(item.quantityBefore)}</TableCell>
                {isCount && <TableCell className="text-right tabular-nums">{item.countedQuantity ? formatQty(item.countedQuantity) : "—"}</TableCell>}
                <TableCell className={`text-right font-medium tabular-nums ${item.quantityChange.isNegative() ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"}`}>
                  {formatChange(item.quantityChange)} <span className="text-xs font-normal text-muted-foreground">{item.product.unit}</span>
                </TableCell>
                {showCost && <TableCell className="hidden text-right tabular-nums md:table-cell">{item.unitCost ? formatAmount(item.unitCost) : "—"}</TableCell>}
                {showCost && <TableCell className="hidden text-right tabular-nums md:table-cell">{item.totalCost ? formatAmount(item.totalCost) : "—"}</TableCell>}
                <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">{item.reason ?? ""}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          {showCost && adjustment.totalCost !== null && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={isCount ? 5 : 4} className="hidden text-right md:table-cell">
                  Total
                </TableCell>
                <TableCell className="hidden text-right font-medium tabular-nums md:table-cell">{formatAmount(adjustment.totalCost)}</TableCell>
                <TableCell className="hidden lg:table-cell" />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>
      {adjustment.type === "DAMAGE" && (
        <p className="mt-3 text-sm text-muted-foreground">
          The units moved to {adjustment.toLocation?.name.toLowerCase()} at the same cost. They stay in the stock value until written off or returned to the supplier.
        </p>
      )}
    </>
  );
}
