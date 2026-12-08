import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, WalletIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatDateOnly } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { supplierPaymentListQuery } from "@/lib/validations/purchases";
import { listSupplierPayments } from "@/services/supplier-payment.service";

export const metadata: Metadata = { title: "Supplier payments" };

export default async function SupplierPaymentsPage({ searchParams }: PageProps<"/purchases/payments">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = supplierPaymentListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : supplierPaymentListQuery.parse({});
  const result = await listSupplierPayments(user, query);
  keepPageInRange("/purchases/payments", params, result);
  const canPay = can(user, "supplier_payments.manage");
  const filtered = !!(query.q || query.status || query.supplierId);

  return (
    <>
      <PageHeader
        title="Supplier payments"
        description="Money paid to suppliers. A wrong payment is voided (kept on record), never deleted."
        actions={
          canPay ? (
            <Button asChild>
              <Link href="/purchases/payments/new">
                <PlusIcon /> Record payment
              </Link>
            </Button>
          ) : undefined
        }
      />
      <Toolbar>
        <SearchInput placeholder="SP number, reference or supplier…" />
        <FilterSelect
          param="status"
          label="Status"
          allLabel="All payments"
          options={[
            { value: "POSTED", label: "Recorded" },
            { value: "VOIDED", label: "Voided" },
          ]}
        />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState icon={WalletIcon} title={filtered ? "No payments match" : "No supplier payments yet"} description={filtered ? "Try other words or clear the filters." : undefined} />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="hidden md:table-cell">Paid by</TableHead>
                <TableHead className="hidden lg:table-cell">Reference</TableHead>
                <TableHead>Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((p) => (
                <TableRow key={p.id} className="relative">
                  <TableCell>
                    <Link href={`/purchases/payments/${p.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                      {p.paymentNumber}
                    </Link>
                    {p.status === "VOIDED" && (
                      <Badge variant="outline" className="ml-2">
                        Voided
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-56 truncate">{p.supplier.name}</TableCell>
                  <TableCell className={`text-right tabular-nums ${p.status === "VOIDED" ? "text-muted-foreground line-through" : ""}`}>{formatAmount(p.amount)}</TableCell>
                  <TableCell className="hidden md:table-cell">{p.paymentMethod.name}</TableCell>
                  <TableCell className="hidden max-w-48 truncate lg:table-cell">{p.reference ?? ""}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{formatDateOnly(p.paidOn)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/purchases/payments" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
