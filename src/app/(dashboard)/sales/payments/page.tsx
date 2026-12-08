import type { Metadata } from "next";
import Link from "next/link";
import { BanknoteIcon, PlusIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { DateRangeFilter, FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatDateOnly, shopPeriods } from "@/lib/dates";
import { formatAmount, formatMoney } from "@/lib/money";
import { CUSTOMER_PAYMENT_STATUS_OPTIONS } from "@/lib/sales/labels";
import { customerPaymentListQuery } from "@/lib/validations/credit";
import { listCustomerPayments } from "@/services/customer-payment.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Customer payments" };

export default async function CustomerPaymentsPage({ searchParams }: PageProps<"/sales/payments">) {
  const user = await requirePageUser();
  if (!can(user, "customers.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = customerPaymentListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : customerPaymentListQuery.parse({});
  const [result, localization] = await Promise.all([listCustomerPayments(user, query), getSetting("localization")]);
  keepPageInRange("/sales/payments", params, result);
  const filtered = !!(query.q || query.status || query.customerId || query.from || query.to);

  return (
    <>
      <PageHeader
        title="Customer payments"
        description="Money customers paid against their account (credit sales and opening balances). A wrong payment is voided, never deleted."
        actions={
          can(user, "customer_payments.manage") ? (
            <Button asChild>
              <Link href="/sales/payments/new">
                <PlusIcon /> Receive payment
              </Link>
            </Button>
          ) : undefined
        }
      />
      <Toolbar>
        <SearchInput placeholder="Receipt number, reference or customer…" />
        <FilterSelect param="status" label="Status" allLabel="All payments" options={CUSTOMER_PAYMENT_STATUS_OPTIONS} />
        <DateRangeFilter {...shopPeriods(localization.timezone)} />
      </Toolbar>
      {result.rows.length > 0 && (
        <p className="mb-3 text-sm text-muted-foreground">
          {filtered ? "Received (filtered, voided excluded)" : "Received in total (voided excluded)"}:{" "}
          <span className="font-medium text-foreground tabular-nums">{formatMoney(result.received, localization.currency)}</span>
        </p>
      )}
      {result.rows.length === 0 ? (
        <EmptyState
          icon={BanknoteIcon}
          title={filtered ? "No payments match" : "No customer payments yet"}
          description={filtered ? "Try other words or clear the filters." : "Payments customers make against what they owe appear here."}
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Receipt</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="hidden md:table-cell">Paid by</TableHead>
                <TableHead className="hidden lg:table-cell">Reference</TableHead>
                <TableHead className="hidden lg:table-cell">Received by</TableHead>
                <TableHead>Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((p) => (
                <TableRow key={p.id} className="relative">
                  <TableCell>
                    <Link href={`/sales/payments/${p.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                      {p.receiptNumber}
                    </Link>
                    {p.status === "VOIDED" && (
                      <Badge variant="outline" className="ml-2">
                        Voided
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-56 truncate">{p.customer.name}</TableCell>
                  <TableCell className={`text-right tabular-nums ${p.status === "VOIDED" ? "text-muted-foreground line-through" : ""}`}>{formatAmount(p.amount)}</TableCell>
                  <TableCell className="hidden md:table-cell">{p.paymentMethod.name}</TableCell>
                  <TableCell className="hidden max-w-48 truncate lg:table-cell">{p.reference ?? ""}</TableCell>
                  <TableCell className="hidden text-sm lg:table-cell">{p.createdBy.fullName}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{formatDateOnly(p.receivedOn)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/sales/payments" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
