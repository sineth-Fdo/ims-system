import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleCheckIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { CustomerPaymentForm } from "@/components/sales/customer-payment-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, localDateString } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { receivablesQuery } from "@/lib/validations/credit";
import { getCustomerOpenInvoices } from "@/services/customer-payment.service";
import { listReceivables } from "@/services/customer-account.service";
import { listPaymentMethods } from "@/services/payment-method.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Receive customer payment" };

/**
 * ?customerId=…&saleId=… opens the form for that customer (and invoice). Without a customer, the
 * page lists the customers who owe money to choose from (only they can pay against an account).
 */
export default async function NewCustomerPaymentPage({ searchParams }: PageProps<"/sales/payments/new">) {
  const user = await requirePageUser();
  if (!can(user, "customer_payments.manage")) return <AccessDenied message="You need the 'record customer payments' permission." />;
  const params = await searchParams;
  const customerId = uuid.safeParse(params.customerId);
  const saleId = uuid.safeParse(params.saleId);
  const localization = await getSetting("localization");

  if (!customerId.success) {
    const parsed = receivablesQuery.safeParse({ ...params, pageSize: 50 });
    const owing = await listReceivables(user, parsed.success ? parsed.data : receivablesQuery.parse({ pageSize: 50 }));
    return (
      <>
        <PageHeader title="Receive customer payment" description="Choose the customer who is paying. Only customers who owe money are listed." />
        <Toolbar>
          <SearchInput placeholder="Customer name, code or phone…" />
        </Toolbar>
        {owing.rows.length === 0 ? (
          <EmptyState icon={CircleCheckIcon} title={params.q ? "No customer owing money matches" : "No customer owes anything"} />
        ) : (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead className="text-right">Owes</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Overdue</TableHead>
                  <TableHead className="hidden md:table-cell">Earliest due</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {owing.rows.map((r) => (
                  <TableRow key={r.customerId} className="relative">
                    <TableCell>
                      <Link href={`/sales/payments/new?customerId=${r.customerId}`} className="font-medium after:absolute after:inset-0 hover:underline">
                        {r.name}
                      </Link>
                      <div className="font-mono text-xs text-muted-foreground">
                        {r.code}
                        {r.phone ? ` · ${r.phone}` : ""}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{formatAmount(r.amountDue)}</TableCell>
                    <TableCell className={`hidden text-right tabular-nums sm:table-cell ${Number(r.overdueAmount) > 0 ? "text-destructive" : "text-muted-foreground"}`}>
                      {Number(r.overdueAmount) > 0 ? formatAmount(r.overdueAmount) : "—"}
                    </TableCell>
                    <TableCell className="hidden text-sm md:table-cell">{r.oldestDueDate ? formatDateOnly(r.oldestDueDate) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </>
    );
  }

  const [open, methods] = await Promise.all([
    getCustomerOpenInvoices(user, customerId.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    listPaymentMethods(user),
  ]);
  if (!methods.length) return <EmptyState title="No payment methods" description="Turn on at least one payment method in Settings first." />;

  return (
    <>
      <PageHeader title="Receive customer payment" description={`${open.customer.name} · ${open.customer.code}`} />
      {open.invoices.length === 0 ? (
        <EmptyState
          icon={CircleCheckIcon}
          title={`${open.customer.name} doesn't owe anything`}
          description="Every credit sale and the opening balance are paid."
          action={
            <Link href={`/customers/${open.customer.id}?tab=account`} className="text-sm underline">
              Back to the customer
            </Link>
          }
        />
      ) : (
        <CustomerPaymentForm
          open={open}
          paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
          focusSaleId={saleId.success ? saleId.data : null}
          today={localDateString(new Date(), localization.timezone)}
          currency={localization.currency}
        />
      )}
    </>
  );
}
