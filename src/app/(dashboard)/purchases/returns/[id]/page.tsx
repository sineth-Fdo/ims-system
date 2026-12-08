import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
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
import { formatQty } from "@/lib/inventory/labels";
import { uuid } from "@/lib/validations/common";
import { getPurchaseReturn } from "@/services/purchase-return.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Return to supplier" };

export default async function PurchaseReturnDetailPage({ params }: PageProps<"/purchases/returns/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [ret, localization] = await Promise.all([
    getPurchaseReturn(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("localization"),
  ]);
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, localization.currency);

  return (
    <>
      <PageHeader title={ret.returnNumber} description={`${ret.supplier.name} · posted ${formatDateTime(ret.createdAt, localization.timezone)}`} />
      <Card className="mb-6">
        <CardContent>
          <DetailList
            items={[
              {
                label: "Supplier",
                value: (
                  <Link href={`/suppliers/${ret.supplier.id}`} className="underline">
                    {ret.supplier.name}
                  </Link>
                ),
              },
              {
                label: "Purchase",
                value: (
                  <Link href={`/purchases/${ret.purchase.id}`} className="font-mono underline">
                    {ret.purchase.purchaseNumber}
                  </Link>
                ),
              },
              { label: "Taken from", value: ret.location.name },
              { label: "Reason", value: ret.reason },
              { label: "Notes", value: ret.notes && <span className="whitespace-pre-line">{ret.notes}</span> },
              { label: "Value", value: money(ret.totalAmount) },
              { label: "Taken off what you owe", value: money(ret.creditAmount) },
              ...(!ret.refundAmount.isZero()
                ? [{ label: "Paid back to you", value: `${money(ret.refundAmount)} · ${ret.refundMethod?.name}${ret.refundReference ? ` · ${ret.refundReference}` : ""}` }]
                : []),
              { label: "Posted by", value: ret.createdBy.fullName },
            ]}
          />
        </CardContent>
      </Card>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead className="text-right">Quantity</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Cost / unit</TableHead>
              <TableHead className="text-right">Value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ret.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <Link href={`/products/${item.product.id}`} className="font-medium hover:underline">
                    {item.product.name}
                  </Link>
                  <div className="font-mono text-xs text-muted-foreground">{item.product.sku}</div>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatQty(item.quantity)} <span className="text-xs text-muted-foreground">{item.product.unit}</span>
                </TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatAmount(item.unitCost)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatAmount(item.lineTotal)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={3} className="text-right">
                Total
              </TableCell>
              <TableCell className="text-right font-medium tabular-nums">{formatAmount(ret.totalAmount)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </>
  );
}
