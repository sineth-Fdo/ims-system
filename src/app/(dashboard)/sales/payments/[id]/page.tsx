import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrinterIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { getCustomerPayment } from "@/services/customer-payment.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Customer payment" };

export default async function CustomerPaymentPage({ params, searchParams }: PageProps<"/sales/payments/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "customers.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [payment, localization, query] = await Promise.all([
    getCustomerPayment(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("localization"),
    searchParams,
  ]);
  const voided = payment.status === "VOIDED";
  const tz = localization.timezone;

  return (
    <>
      <PageHeader
        title={payment.receiptNumber}
        description={`${payment.customer.name} · received ${formatDateOnly(payment.receivedOn)}`}
        actions={
          <>
            <Button variant={query.done ? "default" : "outline"} asChild>
              <a href={`/sales/payments/${payment.id}/receipt`} target="_blank" rel="noopener">
                <PrinterIcon /> Print receipt
              </a>
            </Button>
            {!voided && can(user, "customer_payments.void") && (
              <VoidButton
                url={`/api/sales/payments/${payment.id}/void`}
                label="Void payment"
                title={`Void ${payment.receiptNumber}?`}
                description="Use this when the payment was entered by mistake or a cheque bounced. It stays on record as voided, and the invoices it paid are owed again."
                done={`${payment.receiptNumber} voided.`}
              />
            )}
          </>
        }
      />
      {voided && (
        <div role="status" className="mb-4 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
          Voided by {payment.voidedBy?.fullName} on {formatDateTime(payment.voidedAt!, tz)}: {payment.voidReason}
        </div>
      )}
      <Card className="mb-6">
        <CardContent>
          <DetailList
            items={[
              { label: "Status", value: voided ? <Badge variant="outline">Voided</Badge> : <Badge>Recorded</Badge> },
              {
                label: "Customer",
                value: (
                  <Link href={`/customers/${payment.customer.id}?tab=account`} className="underline">
                    {payment.customer.name}
                  </Link>
                ),
              },
              { label: "Amount", value: <span className={voided ? "line-through" : "font-medium"}>{formatMoney(payment.amount, localization.currency)}</span> },
              { label: "Paid by", value: payment.paymentMethod.name },
              { label: "Reference", value: payment.reference },
              { label: "Notes", value: payment.notes && <span className="whitespace-pre-line">{payment.notes}</span> },
              { label: "Received by", value: `${payment.createdBy.fullName}, ${formatDateTime(payment.createdAt, tz)}` },
            ]}
          />
        </CardContent>
      </Card>
      <h2 className="mb-2 text-base font-semibold">Invoices paid</h2>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Invoice</TableHead>
              <TableHead className="hidden sm:table-cell">Date</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Invoice total</TableHead>
              <TableHead className="text-right">Paid</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {payment.allocations.map((a) => (
              <TableRow key={a.id}>
                <TableCell>
                  {a.sale ? (
                    <Link href={`/sales/${a.sale.id}`} className="font-mono hover:underline">
                      {a.sale.invoiceNumber}
                    </Link>
                  ) : (
                    "Opening balance"
                  )}
                </TableCell>
                <TableCell className="hidden text-sm sm:table-cell">{a.sale ? formatDateTime(a.sale.soldAt, tz) : formatDateOnly(a.openingBalance!.asOfDate)}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatAmount(a.sale?.grandTotal ?? a.openingBalance!.amount)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatAmount(a.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
