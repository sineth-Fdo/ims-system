import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BanknoteIcon, FileTextIcon, PrinterIcon, Undo2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { VoidButton } from "@/components/purchases/void-button";
import { SaleStatusBadge } from "@/components/sales/status-badges";
import { PaymentStatusBadge } from "@/components/purchases/status-badges";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { dec, formatAmount, formatMoney } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { saleCustomerName } from "@/lib/sales/labels";
import { uuid } from "@/lib/validations/common";
import { canVoidSale, getSale } from "@/services/sale.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Sale" };

export default async function SaleDetailPage({ params }: PageProps<"/sales/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "sales.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [sale, localization] = await Promise.all([
    getSale(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("localization"),
  ]);
  const tz = localization.timezone;
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, localization.currency);
  const completed = sale.status === "COMPLETED";
  const returnable = completed && sale.items.some((i) => dec(i.quantity).gt(dec(i.returnedQuantity)));
  const postedPayments = sale.paymentAllocations.filter((a) => a.payment.status === "POSTED");
  const voidable =
    can(user, "sales.void") && postedPayments.length === 0 && canVoidSale({ status: sale.status, soldAt: sale.soldAt, returnCount: sale.returns.length }, tz);
  const owed = dec(sale.amountDue);
  const onAccount = sale.grandTotal.minus(dec(sale.paidAtTill));
  const showCost = sale.costTotal !== null;
  const anyDiscount = sale.items.some((i) => !i.discountAmount.isZero() || !i.billDiscountShare.isZero());
  const anyTax = !sale.taxTotal.isZero();
  const revenue = sale.grandTotal.minus(sale.taxTotal);
  const returnedRevenue = sale.items.reduce((s, i) => s.plus(dec(i.returnedValue)).minus(dec(i.returnedTax)), dec(0));
  const returnedCost = sale.items.reduce((s, i) => s.plus(dec(i.returnedCost ?? 0)), dec(0));
  const labelSpan = 3 + (anyDiscount ? 1 : 0) + (anyTax ? 1 : 0) + (showCost ? 1 : 0);
  const profit = showCost && completed ? revenue.minus(returnedRevenue).minus(dec(sale.costTotal!).minus(returnedCost)) : null;

  return (
    <>
      <PageHeader
        title={sale.invoiceNumber}
        description={`${saleCustomerName(sale)} · ${formatDateTime(sale.soldAt, tz)}`}
        actions={
          <>
            <Button variant="outline" asChild>
              <a href={`/sales/${sale.id}/receipt`} target="_blank" rel="noopener">
                <PrinterIcon /> Receipt
              </a>
            </Button>
            <Button variant="outline" asChild>
              <a href={`/sales/${sale.id}/invoice`} target="_blank" rel="noopener">
                <FileTextIcon /> A4 invoice
              </a>
            </Button>
            {owed.gt(0) && sale.customer && can(user, "customer_payments.manage") && (
              <Button asChild>
                <Link href={`/sales/payments/new?customerId=${sale.customer.id}&saleId=${sale.id}`}>
                  <BanknoteIcon /> Receive payment
                </Link>
              </Button>
            )}
            {returnable && can(user, "returns.sales") && (
              <Button variant="outline" asChild>
                <Link href={`/sales/${sale.id}/return`}>
                  <Undo2Icon /> Return goods
                </Link>
              </Button>
            )}
            {voidable && (
              <VoidButton
                url={`/api/sales/${sale.id}/void`}
                label="Void sale"
                title={`Void ${sale.invoiceNumber}?`}
                description={`Use this for a sale rung up by mistake. The stock goes back on the shelf and the customer gets ${money(sale.paidAmount)} back, the way they paid${onAccount.gt(0) ? `; the ${money(onAccount)} put on their account is cancelled` : ""}. The sale stays in the history, marked voided. This can't be undone.`}
                done={`${sale.invoiceNumber} voided. Give the customer back ${money(sale.paidAmount)}.`}
              />
            )}
          </>
        }
      />

      {sale.status === "VOIDED" && (
        <div className="mb-6 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <p className="font-medium text-destructive">Voided {sale.voidedAt ? formatDateTime(sale.voidedAt, tz) : ""} by {sale.voidedBy?.fullName ?? "—"}</p>
          <p className="mt-1">Reason: {sale.voidReason}</p>
          <p className="mt-1 text-muted-foreground">The stock was put back and the sale no longer counts in the takings.</p>
        </div>
      )}

      <Card className="mb-6">
        <CardContent>
          <DetailList
            items={[
              {
                label: "Status",
                value: (
                  <span className="flex flex-wrap gap-1">
                    <SaleStatusBadge status={sale.status} />
                    {completed && sale.customer && <PaymentStatusBadge status={sale.paymentStatus} overdue={sale.overdue} />}
                  </span>
                ),
              },
              {
                label: "Customer",
                value: sale.customer ? (
                  <Link href={`/customers/${sale.customer.id}`} className="underline">
                    {sale.customer.name}
                  </Link>
                ) : (
                  [sale.walkInName ?? "Walk-in customer", sale.walkInPhone].filter(Boolean).join(" · ")
                ),
              },
              { label: "Cashier", value: sale.soldBy.fullName },
              {
                label: "Paid at the till",
                value: sale.payments.length
                  ? sale.payments
                      .map((p) => `${p.paymentMethod.name} ${formatAmount(p.amount)}${p.reference ? ` (${p.reference})` : ""}`)
                      .join(" · ")
                  : onAccount.gt(0)
                    ? "Nothing"
                    : "Nothing to pay",
              },
              ...(onAccount.gt(0)
                ? [
                    {
                      label: "On account",
                      value: (
                        <span>
                          {money(onAccount)}
                          {sale.dueDate && <span className={sale.overdue ? "font-medium text-destructive" : "text-muted-foreground"}> · due {formatDateOnly(sale.dueDate)}</span>}
                        </span>
                      ),
                    },
                    ...(completed ? [{ label: "Still owed", value: <span className={owed.gt(0) ? "font-medium" : ""}>{money(owed)}</span> }] : []),
                  ]
                : []),
              ...(dec(sale.changeAmount).gt(0) ? [{ label: "Change given", value: money(sale.changeAmount) }] : []),
              ...(!sale.returnedAmount.isZero() ? [{ label: "Returned", value: `${money(sale.returnedAmount)} · ${money(sale.refundedAmount)} refunded` }] : []),
              ...(profit !== null ? [{ label: "Gross profit", value: `${money(profit)}${!returnedRevenue.isZero() ? " (after returns)" : ""}` }] : []),
              { label: "Notes", value: sale.notes && <span className="whitespace-pre-line">{sale.notes}</span> },
            ]}
          />
        </CardContent>
      </Card>

      <div className="mb-6 rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Price</TableHead>
              {anyDiscount && <TableHead className="hidden text-right md:table-cell">Discount</TableHead>}
              {anyTax && <TableHead className="hidden text-right md:table-cell">Tax</TableHead>}
              {showCost && <TableHead className="hidden text-right lg:table-cell">Cost</TableHead>}
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sale.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <Link href={`/products/${item.productId}`} className="font-medium hover:underline">
                    {item.productName}
                  </Link>
                  <div className="font-mono text-xs text-muted-foreground">{item.sku}</div>
                  {dec(item.returnedQuantity).gt(0) && (
                    <div className="text-xs text-muted-foreground">
                      {formatQty(item.returnedQuantity)} returned
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatQty(item.quantity)} <span className="text-xs text-muted-foreground">{item.unit}</span>
                </TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatAmount(item.unitPrice)}</TableCell>
                {anyDiscount && (
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    {item.discountAmount.plus(item.billDiscountShare).isZero() ? "" : `−${formatAmount(item.discountAmount.plus(item.billDiscountShare))}`}
                  </TableCell>
                )}
                {anyTax && (
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    {item.taxAmount.isZero() ? "" : `${formatAmount(item.taxAmount)} (${item.taxRate.toString()}%)`}
                  </TableCell>
                )}
                {showCost && <TableCell className="hidden text-right tabular-nums lg:table-cell">{item.lineCost ? formatAmount(item.lineCost) : "—"}</TableCell>}
                <TableCell className="text-right tabular-nums">{formatAmount(item.lineTotal)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <FooterRow span={labelSpan} label="Subtotal" value={formatAmount(sale.subtotal)} />
            {!sale.discountTotal.isZero() && (
              <FooterRow
                span={labelSpan}
                label={sale.discountAmount.isZero() ? "Discounts" : `Discounts (bill ${formatAmount(sale.discountAmount)})`}
                value={`−${formatAmount(sale.discountTotal)}`}
              />
            )}
            {anyTax && (
              <FooterRow
                span={labelSpan}
                label={sale.pricesIncludeTax ? "Tax included" : "Tax"}
                value={formatAmount(sale.taxTotal)}
              />
            )}
            <FooterRow span={labelSpan} label="Total" value={money(sale.grandTotal)} strong />
          </TableFooter>
        </Table>
      </div>

      {sale.returns.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Returns</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {sale.returns.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <Link href={`/sales/returns/${r.id}`} className="font-mono font-medium hover:underline">
                      {r.returnNumber}
                    </Link>{" "}
                    <span className="text-muted-foreground">· {formatDateTime(r.createdAt, tz)} · {r.reason}</span>
                  </span>
                  <span className="tabular-nums">
                    {formatAmount(r.totalAmount)}
                    {!r.creditAmount.isZero() && <span className="text-muted-foreground"> · {formatAmount(r.creditAmount)} off what was owed</span>}
                    {!r.refundAmount.isZero() && (
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatAmount(r.refundAmount)} refunded by {r.refundMethod?.name}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {sale.paymentAllocations.length > 0 && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="text-base">Payments received</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {sale.paymentAllocations.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <Link href={`/sales/payments/${a.payment.id}`} className="font-mono font-medium hover:underline">
                      {a.payment.receiptNumber}
                    </Link>{" "}
                    <span className="text-muted-foreground">
                      · {formatDateOnly(a.payment.receivedOn)} · {a.payment.paymentMethod.name}
                    </span>
                  </span>
                  <span className={`tabular-nums ${a.payment.status === "VOIDED" ? "text-muted-foreground line-through" : ""}`}>
                    {formatAmount(a.amount)}
                    {a.payment.status === "VOIDED" && <span className="ml-1 no-underline">(voided)</span>}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {completed && !voidable && can(user, "sales.void") && sale.returns.length === 0 && (
        <p className="mt-4 text-xs text-muted-foreground">
          {postedPayments.length > 0
            ? "A customer payment was put against this sale, so it can't be voided. Void that payment first, or take a return."
            : "Only today's sales can be voided. To correct an earlier sale, take a return."}
        </p>
      )}
    </>
  );
}

function FooterRow({ span, label, value, strong = false }: { span: number; label: string; value: string; strong?: boolean }) {
  return (
    <TableRow>
      <TableCell colSpan={span} className="text-right">
        {label}
      </TableCell>
      <TableCell className={`text-right tabular-nums ${strong ? "font-semibold" : ""}`}>{value}</TableCell>
    </TableRow>
  );
}
