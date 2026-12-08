import type { Metadata } from "next";
import Link from "next/link";
import { CircleCheckIcon } from "lucide-react";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatDateOnly } from "@/lib/dates";
import { formatAmount, formatMoney } from "@/lib/money";
import { payablesQuery } from "@/lib/validations/purchases";
import { getPayablesSummary, listPayables } from "@/services/supplier-account.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Owed to suppliers" };

export default async function PayablesPage({ searchParams }: PageProps<"/purchases/payables">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = payablesQuery.safeParse(params);
  const query = parsed.success ? parsed.data : payablesQuery.parse({});
  const [result, summary, localization] = await Promise.all([listPayables(user, query), getPayablesSummary(user), getSetting("localization")]);
  keepPageInRange("/purchases/payables", params, result);
  const canPay = can(user, "supplier_payments.manage");

  return (
    <>
      <PageHeader title="Owed to suppliers" description="Unpaid bills from received purchases and opening balances, by supplier. Most overdue first." />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>Owed in total</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{formatMoney(summary.owed, localization.currency)}</CardTitle>
            <p className="text-xs text-muted-foreground">{summary.suppliers} suppliers</p>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Overdue</CardDescription>
            <CardTitle className={`text-2xl tabular-nums ${Number(summary.overdue) > 0 ? "text-destructive" : ""}`}>{formatMoney(summary.overdue, localization.currency)}</CardTitle>
            <p className="text-xs text-muted-foreground">{summary.overdueSuppliers} suppliers past a due date</p>
          </CardHeader>
        </Card>
      </div>
      <Toolbar>
        <SearchInput placeholder="Supplier name or code…" />
        <FilterSelect param="overdue" label="Show" allLabel="Everyone owed" options={[{ value: "1", label: "Only overdue" }]} />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState icon={CircleCheckIcon} title={query.q || query.overdue ? "No suppliers match" : "Nothing owed"} description={query.q || query.overdue ? undefined : "Every received purchase is paid."} />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Supplier</TableHead>
                <TableHead className="text-right">Owed</TableHead>
                <TableHead className="text-right">Overdue</TableHead>
                <TableHead className="hidden text-right md:table-cell">Bills</TableHead>
                <TableHead className="hidden lg:table-cell">Earliest due</TableHead>
                {canPay && (
                  <TableHead className="w-28">
                    <span className="sr-only">Pay</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((r) => (
                <TableRow key={r.supplierId}>
                  <TableCell>
                    <Link href={`/suppliers/${r.supplierId}?tab=account`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    <div className="font-mono text-xs text-muted-foreground">
                      {r.code}
                      {r.phone ? ` · ${r.phone}` : ""}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatAmount(r.amountDue)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${Number(r.overdueAmount) > 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}>
                    {Number(r.overdueAmount) > 0 ? formatAmount(r.overdueAmount) : "—"}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{r.openBills}</TableCell>
                  <TableCell className="hidden text-sm lg:table-cell">{r.oldestDueDate ? formatDateOnly(r.oldestDueDate) : "—"}</TableCell>
                  {canPay && (
                    <TableCell>
                      <Link href={`/purchases/payments/new?supplierId=${r.supplierId}`} className="text-sm font-medium underline">
                        Pay
                      </Link>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/purchases/payables" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
