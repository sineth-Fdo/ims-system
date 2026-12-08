import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { PaymentStatusBadge, PurchaseStatusBadge } from "@/components/purchases/status-badges";
import { PurchaseActions } from "@/components/purchases/purchase-actions";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { dec, formatAmount, formatMoney, type DecimalInput } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { uuid } from "@/lib/validations/common";
import { getPurchase } from "@/services/purchase.service";
import { listPaymentMethods } from "@/services/payment-method.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Purchase" };

export default async function PurchasePage({ params }: PageProps<"/purchases/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const canManage = can(user, "purchases.manage");
  const canPay = can(user, "supplier_payments.manage");
  const canReturn = can(user, "returns.purchases");
  const [purchase, localization, methods] = await Promise.all([
    getPurchase(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("localization"),
    canPay ? listPaymentMethods(user) : Promise.resolve([]),
  ]);
  const tz = localization.timezone;
  const money = (v: DecimalInput) => formatMoney(v, localization.currency);
  const received = purchase.status === "RECEIVED";
  const anyDiscount = purchase.items.some((i) => !i.discountAmount.isZero());
  const anyReturned = purchase.items.some((i) => dec(i.returnedQuantity).gt(0));
  const canReturnMore = purchase.items.some((i) => dec(i.quantity).gt(dec(i.returnedQuantity)));
  const activeAllocations = purchase.allocations.filter((a) => a.payment.status === "POSTED");
  const voidedAllocations = purchase.allocations.filter((a) => a.payment.status === "VOIDED");

  const statusLine =
    purchase.status === "DRAFT"
      ? `Draft · created ${formatDateTime(purchase.createdAt, tz)}`
      : purchase.status === "RECEIVED"
        ? `Received ${formatDateTime(purchase.receivedAt!, tz)}`
        : `Cancelled ${formatDateTime(purchase.cancelledAt!, tz)}`;

  return (
    <>
      <PageHeader
        title={purchase.purchaseNumber}
        description={`${purchase.supplier.name} · ${statusLine}`}
        actions={
          <PurchaseActions
            purchase={{
              id: purchase.id,
              purchaseNumber: purchase.purchaseNumber,
              status: purchase.status,
              grandTotal: purchase.grandTotal.toString(),
              amountDue: purchase.amountDue,
              supplierId: purchase.supplierId,
              lineCount: purchase.items.length,
              canReturnMore,
            }}
            canManage={canManage}
            canPay={canPay}
            canReturn={canReturn}
            paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
            currency={localization.currency}
          />
        }
      />
      {purchase.status === "CANCELLED" && (
        <div role="status" className="mb-4 rounded-lg border bg-muted px-4 py-3 text-sm">
          Cancelled by {purchase.cancelledBy?.fullName}: {purchase.cancelReason}
        </div>
      )}

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent>
            <DetailList
              items={[
                {
                  label: "Status",
                  value: (
                    <span className="flex flex-wrap gap-1">
                      <PurchaseStatusBadge status={purchase.status} />
                      {received && <PaymentStatusBadge status={purchase.paymentStatus} overdue={purchase.overdue} />}
                    </span>
                  ),
                },
                {
                  label: "Supplier",
                  value: (
                    <Link href={`/suppliers/${purchase.supplier.id}`} className="underline">
                      {purchase.supplier.name}
                    </Link>
                  ),
                },
                { label: "Supplier invoice", value: purchase.supplierInvoiceNumber },
                { label: "Invoice date", value: purchase.supplierInvoiceDate && formatDateOnly(purchase.supplierInvoiceDate) },
                {
                  label: "Due date",
                  value: purchase.dueDate ? (
                    <span className={purchase.overdue ? "font-medium text-destructive" : undefined}>{formatDateOnly(purchase.dueDate)}</span>
                  ) : received ? (
                    "No due date"
                  ) : purchase.supplier.paymentTermsDays != null ? (
                    `Set on receipt (${purchase.supplier.paymentTermsDays} days)`
                  ) : null,
                },
                { label: "Stock goes to", value: purchase.location.name },
                { label: "Created by", value: `${purchase.createdBy.fullName}, ${formatDateTime(purchase.createdAt, tz)}` },
                ...(purchase.receivedBy ? [{ label: "Received by", value: purchase.receivedBy.fullName }] : []),
                { label: "Notes", value: purchase.notes && <span className="whitespace-pre-line">{purchase.notes}</span> },
              ]}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Amounts</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-2 text-sm">
              <Row label="Products" value={formatAmount(purchase.subtotal)} />
              {!purchase.chargesTotal.isZero() && <Row label="Charges" value={formatAmount(purchase.chargesTotal)} />}
              {!purchase.taxAmount.isZero() && <Row label="Tax" value={formatAmount(purchase.taxAmount)} />}
              {!purchase.discountAmount.isZero() && <Row label="Discount on the bill" value={formatAmount(purchase.discountAmount.negated())} />}
              <Row label="Total" value={money(purchase.grandTotal)} strong />
              {received && (
                <>
                  {!purchase.returnedAmount.isZero() && <Row label="Returned" value={formatAmount(purchase.returnedAmount.negated())} />}
                  <Row label="Paid" value={formatAmount(purchase.paidAmount.negated())} />
                  {!purchase.refundedAmount.isZero() && <Row label="Refunded to you" value={formatAmount(purchase.refundedAmount)} />}
                  <Row label="Still owed" value={money(purchase.amountDue)} strong />
                </>
              )}
            </dl>
          </CardContent>
        </Card>
      </div>

      <div className="mb-6 rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead className="text-right">Quantity</TableHead>
              <TableHead className="text-right">Unit price</TableHead>
              {anyDiscount && <TableHead className="hidden text-right md:table-cell">Discount</TableHead>}
              <TableHead className="text-right">Line total</TableHead>
              <TableHead className="hidden text-right lg:table-cell" title="Unit price plus its share of charges and tax, less discounts: the cost that goes into stock">
                Landed / unit
              </TableHead>
              {anyReturned && <TableHead className="text-right">Returned</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {purchase.items.map((item) => (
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
                <TableCell className="text-right tabular-nums">{formatAmount(item.unitCost)}</TableCell>
                {anyDiscount && <TableCell className="hidden text-right tabular-nums md:table-cell">{item.discountAmount.isZero() ? "—" : formatAmount(item.discountAmount)}</TableCell>}
                <TableCell className="text-right tabular-nums">{formatAmount(item.lineTotal)}</TableCell>
                <TableCell className="hidden text-right text-muted-foreground tabular-nums lg:table-cell">{formatAmount(item.landedUnitCost)}</TableCell>
                {anyReturned && <TableCell className="text-right tabular-nums">{dec(item.returnedQuantity).gt(0) ? formatQty(item.returnedQuantity) : "—"}</TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {purchase.charges.length > 0 && (
        <Section title="Charges">
          <ul className="space-y-1 text-sm">
            {purchase.charges.map((c) => (
              <li key={c.id} className="flex justify-between gap-4">
                <span>{c.description}</span>
                <span className="tabular-nums">{formatAmount(c.amount)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {received && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Section title="Payments">
            {activeAllocations.length === 0 && voidedAllocations.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payments yet.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {[...activeAllocations, ...voidedAllocations].map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-4">
                    <span>
                      <Link href={`/purchases/payments/${a.payment.id}`} className="font-mono hover:underline">
                        {a.payment.paymentNumber}
                      </Link>{" "}
                      <span className="text-muted-foreground">
                        · {formatDateOnly(a.payment.paidOn)} · {a.payment.paymentMethod.name}
                      </span>
                      {a.payment.status === "VOIDED" && (
                        <Badge variant="outline" className="ml-2">
                          Voided
                        </Badge>
                      )}
                    </span>
                    <span className={`tabular-nums ${a.payment.status === "VOIDED" ? "text-muted-foreground line-through" : ""}`}>{formatAmount(a.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Returns to the supplier">
            {purchase.returns.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing returned.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {purchase.returns.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-4">
                    <span>
                      <Link href={`/purchases/returns/${r.id}`} className="font-mono hover:underline">
                        {r.returnNumber}
                      </Link>{" "}
                      <span className="text-muted-foreground">
                        · {formatDateTime(r.createdAt, tz)} · from {r.location.name.toLowerCase()}
                        {!r.refundAmount.isZero() && ` · ${formatAmount(r.refundAmount)} refunded`}
                      </span>
                    </span>
                    <span className="tabular-nums">{formatAmount(r.totalAmount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      )}
    </>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "border-t pt-2 font-semibold" : ""}`}>
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
