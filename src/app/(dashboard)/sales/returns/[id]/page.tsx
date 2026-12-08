import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrinterIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { RETURN_CONDITION_INFO, saleCustomerName } from "@/lib/sales/labels";
import { uuid } from "@/lib/validations/common";
import { getSalesReturn } from "@/services/sales-return.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Customer return" };

export default async function SalesReturnDetailPage({ params }: PageProps<"/sales/returns/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "sales.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [ret, localization] = await Promise.all([
    getSalesReturn(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("localization"),
  ]);
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, localization.currency);
  const customer = saleCustomerName({ customer: ret.customer, walkInName: ret.sale.walkInName });

  return (
    <>
      <PageHeader
        title={ret.returnNumber}
        description={`${customer} · posted ${formatDateTime(ret.createdAt, localization.timezone)}`}
        actions={
          <Button variant="outline" asChild>
            <a href={`/sales/returns/${ret.id}/receipt`} target="_blank" rel="noopener">
              <PrinterIcon /> Return receipt
            </a>
          </Button>
        }
      />
      <Card className="mb-6">
        <CardContent>
          <DetailList
            items={[
              {
                label: "Customer",
                value: ret.customer ? (
                  <Link href={`/customers/${ret.customer.id}`} className="underline">
                    {ret.customer.name}
                  </Link>
                ) : (
                  customer
                ),
              },
              {
                label: "Sale",
                value: (
                  <Link href={`/sales/${ret.sale.id}`} className="font-mono underline">
                    {ret.sale.invoiceNumber}
                  </Link>
                ),
              },
              { label: "Reason", value: ret.reason },
              { label: "Value", value: money(ret.totalAmount) },
              ...(!ret.taxAmount.isZero() ? [{ label: "Tax in the value", value: money(ret.taxAmount) }] : []),
              ...(!ret.creditAmount.isZero() ? [{ label: "Taken off what the customer owes", value: money(ret.creditAmount) }] : []),
              ...(!ret.refundAmount.isZero()
                ? [{ label: "Refunded", value: `${money(ret.refundAmount)} · ${ret.refundMethod?.name}${ret.refundReference ? ` · ${ret.refundReference}` : ""}` }]
                : []),
              ...(ret.costAmount !== null ? [{ label: "Cost of the goods", value: money(ret.costAmount) }] : []),
              { label: "Posted by", value: ret.createdBy.fullName },
              { label: "Notes", value: ret.notes && <span className="whitespace-pre-line">{ret.notes}</span> },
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
              <TableHead className="hidden sm:table-cell">Went to</TableHead>
              <TableHead className="text-right">Value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ret.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <Link href={`/products/${item.productId}`} className="font-medium hover:underline">
                    {item.saleItem.productName}
                  </Link>
                  <div className="font-mono text-xs text-muted-foreground">{item.saleItem.sku}</div>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatQty(item.quantity)} <span className="text-xs text-muted-foreground">{item.saleItem.unit}</span>
                </TableCell>
                <TableCell className="hidden text-sm sm:table-cell">
                  {item.location.name}
                  <div className="text-xs text-muted-foreground">{RETURN_CONDITION_INFO[item.condition].label}</div>
                </TableCell>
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
