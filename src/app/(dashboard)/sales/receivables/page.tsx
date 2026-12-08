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
import { AGEING_LABELS } from "@/lib/sales/credit";
import { AGEING_BUCKETS, receivablesQuery } from "@/lib/validations/credit";
import { getReceivablesSummary, listReceivables } from "@/services/customer-account.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Owed by customers" };

/** Outstanding and overdue customer balances, aged by days past the due date. */
export default async function ReceivablesPage({ searchParams }: PageProps<"/sales/receivables">) {
  const user = await requirePageUser();
  if (!can(user, "customers.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = receivablesQuery.safeParse(params);
  const query = parsed.success ? parsed.data : receivablesQuery.parse({});
  const [result, summary, localization] = await Promise.all([listReceivables(user, query), getReceivablesSummary(user), getSetting("localization")]);
  keepPageInRange("/sales/receivables", params, result);
  const money = (v: string) => formatMoney(v, localization.currency);
  const canReceive = can(user, "customer_payments.manage");
  const amount = (v: string) => (Number(v) > 0 ? formatAmount(v) : "—");

  return (
    <>
      <PageHeader
        title="Owed by customers"
        description="Unpaid credit sales and opening balances, by customer, aged by how long they are past their due date. Most overdue first."
      />
      <div className="mb-4 grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardDescription>Owed in total</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{money(summary.owed)}</CardTitle>
            <p className="text-xs text-muted-foreground">{summary.customers} customers</p>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Overdue</CardDescription>
            <CardTitle className={`text-2xl tabular-nums ${Number(summary.overdue) > 0 ? "text-destructive" : ""}`}>{money(summary.overdue)}</CardTitle>
            <p className="text-xs text-muted-foreground">{summary.overdueCustomers} customers past a due date</p>
          </CardHeader>
        </Card>
      </div>
      <div className="mb-6 grid grid-cols-2 gap-2 rounded-lg border p-3 text-sm sm:grid-cols-5">
        {AGEING_BUCKETS.map((b) => (
          <div key={b}>
            <p className="text-xs text-muted-foreground">{AGEING_LABELS[b]}</p>
            <p className={`font-medium tabular-nums ${b !== "current" && Number(summary.buckets[b]) > 0 ? "text-destructive" : ""}`}>{formatAmount(summary.buckets[b])}</p>
          </div>
        ))}
      </div>
      <Toolbar>
        <SearchInput placeholder="Customer name, code or phone…" />
        <FilterSelect param="overdue" label="Show" allLabel="Everyone who owes" options={[{ value: "1", label: "Only overdue" }]} />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState
          icon={CircleCheckIcon}
          title={query.q || query.overdue ? "No customers match" : "Nothing owed"}
          description={query.q || query.overdue ? undefined : "Every credit sale is paid."}
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead className="text-right">Owes</TableHead>
                {AGEING_BUCKETS.map((b) => (
                  <TableHead key={b} className={`hidden text-right ${b === "current" ? "md:table-cell" : "lg:table-cell"}`}>
                    {AGEING_LABELS[b]}
                  </TableHead>
                ))}
                <TableHead className="text-right md:hidden">Overdue</TableHead>
                <TableHead className="hidden xl:table-cell">Earliest due</TableHead>
                {canReceive && (
                  <TableHead className="w-28">
                    <span className="sr-only">Receive</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((r) => (
                <TableRow key={r.customerId}>
                  <TableCell>
                    <Link href={`/customers/${r.customerId}?tab=account`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    <div className="font-mono text-xs text-muted-foreground">
                      {r.code}
                      {r.phone ? ` · ${r.phone}` : ""}
                      {r.creditLimit ? ` · limit ${formatAmount(r.creditLimit)}` : ""}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatAmount(r.amountDue)}
                    <div className="text-xs font-normal text-muted-foreground">
                      {r.openInvoices} {r.openInvoices === 1 ? "invoice" : "invoices"}
                    </div>
                  </TableCell>
                  {AGEING_BUCKETS.map((b) => (
                    <TableCell
                      key={b}
                      className={`hidden text-right tabular-nums ${b === "current" ? "md:table-cell" : "lg:table-cell"} ${b !== "current" && Number(r[b]) > 0 ? "text-destructive" : "text-muted-foreground"}`}
                    >
                      {amount(r[b])}
                    </TableCell>
                  ))}
                  <TableCell className={`text-right tabular-nums md:hidden ${Number(r.overdueAmount) > 0 ? "text-destructive" : "text-muted-foreground"}`}>
                    {amount(r.overdueAmount)}
                  </TableCell>
                  <TableCell className="hidden text-sm xl:table-cell">{r.oldestDueDate ? formatDateOnly(r.oldestDueDate) : "—"}</TableCell>
                  {canReceive && (
                    <TableCell>
                      <Link href={`/sales/payments/new?customerId=${r.customerId}`} className="text-sm font-medium underline">
                        Receive
                      </Link>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/sales/receivables" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
