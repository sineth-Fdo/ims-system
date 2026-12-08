import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { VoidButton } from "@/components/purchases/void-button";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { formatAmount, formatMoney } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { getSupplierPayment } from "@/services/supplier-payment.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Supplier payment" };

export default async function SupplierPaymentPage({ params }: PageProps<"/purchases/payments/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [payment, localization] = await Promise.all([
    getSupplierPayment(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("localization"),
  ]);
  const voided = payment.status === "VOIDED";

  return (
    <>
      <PageHeader
        title={payment.paymentNumber}
        description={`${payment.supplier.name} · paid ${formatDateOnly(payment.paidOn)}`}
        actions={
          !voided && can(user, "supplier_payments.manage") ? (
            <VoidButton
              url={`/api/purchases/payments/${payment.id}/void`}
              label="Void payment"
              title={`Void ${payment.paymentNumber}?`}
              description="Use this when the payment was entered by mistake or the cheque bounced. It stays on record as voided, and the bills it paid are owed again."
              done={`${payment.paymentNumber} voided.`}
            />
          ) : undefined
        }
      />
      {voided && (
        <div role="status" className="mb-4 rounded-lg border bg-muted px-4 py-3 text-sm">
          Voided by {payment.voidedBy?.fullName} on {formatDateTime(payment.voidedAt!, localization.timezone)}: {payment.voidReason}
        </div>
      )}
      <Card className="mb-6">
        <CardContent>
          <DetailList
            items={[
              { label: "Status", value: voided ? <Badge variant="outline">Voided</Badge> : <Badge>Recorded</Badge> },
              {
                label: "Supplier",
                value: (
                  <Link href={`/suppliers/${payment.supplier.id}`} className="underline">
                    {payment.supplier.name}
                  </Link>
                ),
              },
              { label: "Amount", value: <span className={voided ? "line-through" : "font-medium"}>{formatMoney(payment.amount, localization.currency)}</span> },
              { label: "Paid by", value: payment.paymentMethod.name },
              { label: "Reference", value: payment.reference },
              { label: "Notes", value: payment.notes && <span className="whitespace-pre-line">{payment.notes}</span> },
              { label: "Recorded by", value: `${payment.createdBy.fullName}, ${formatDateTime(payment.createdAt, localization.timezone)}` },
            ]}
          />
        </CardContent>
      </Card>
      <h2 className="mb-2 text-base font-semibold">Bills paid</h2>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Bill</TableHead>
              <TableHead className="hidden sm:table-cell">Supplier invoice</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Bill total</TableHead>
              <TableHead className="text-right">Paid</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {payment.allocations.map((a) => (
              <TableRow key={a.id}>
                <TableCell>
                  {a.purchase ? (
                    <Link href={`/purchases/${a.purchase.id}`} className="font-mono hover:underline">
                      {a.purchase.purchaseNumber}
                    </Link>
                  ) : (
                    `Opening balance (${formatDateOnly(a.openingBalance!.asOfDate)})`
                  )}
                </TableCell>
                <TableCell className="hidden sm:table-cell">{a.purchase?.supplierInvoiceNumber ?? "—"}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatAmount(a.purchase?.grandTotal ?? a.openingBalance!.amount)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatAmount(a.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
