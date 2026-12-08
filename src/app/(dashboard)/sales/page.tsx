import type { Metadata } from "next";
import Link from "next/link";
import { MonitorSmartphoneIcon, ReceiptIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { DateRangeFilter, FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { SaleStatusBadge } from "@/components/sales/status-badges";
import { PaymentStatusBadge } from "@/components/purchases/status-badges";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatDateTime, shopPeriods } from "@/lib/dates";
import { formatAmount, formatMoney } from "@/lib/money";
import { SALE_STATUS_OPTIONS, saleCustomerName } from "@/lib/sales/labels";
import { PAYMENT_FILTER_OPTIONS } from "@/lib/purchases/labels";
import { saleListQuery } from "@/lib/validations/sales";
import { listSales } from "@/services/sale.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Sales" };

export default async function SalesPage({ searchParams }: PageProps<"/sales">) {
  const user = await requirePageUser();
  if (!can(user, "sales.view")) return <AccessDenied />;

  const params = await searchParams;
  const parsed = saleListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : saleListQuery.parse({});
  const [result, localization] = await Promise.all([listSales(user, query), getSetting("localization")]);
  keepPageInRange("/sales", params, result);
  const filtered = !!(query.q || query.status || query.payment || query.from || query.to || query.customerId || query.soldById);
  const periods = shopPeriods(localization.timezone);
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, localization.currency);

  return (
    <>
      <PageHeader
        title="Sales"
        description="Every completed and voided sale. Open one to print it again, void it (same day) or take a return."
        actions={
          can(user, "sales.create") ? (
            <Button asChild>
              <Link href="/pos">
                <MonitorSmartphoneIcon /> Open POS
              </Link>
            </Button>
          ) : undefined
        }
      />
      <Toolbar>
        <SearchInput placeholder="Invoice, customer, phone or product…" />
        <FilterSelect param="status" label="Status" allLabel="All statuses" options={SALE_STATUS_OPTIONS} />
        <FilterSelect param="payment" label="Payment" allLabel="Paid or not" options={PAYMENT_FILTER_OPTIONS} />
        <DateRangeFilter {...periods} />
      </Toolbar>
      <Card className="mb-4 py-4">
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Stat label={`Completed sales${filtered ? " (filtered)" : ""}`} value={result.summary.count.toLocaleString("en")} />
          <Stat label="Sales value" value={money(result.summary.total)} />
          <Stat label="After returns" value={money(result.summary.net)} hint={result.summary.returned !== "0" ? `${formatAmount(result.summary.returned)} returned` : undefined} />
        </CardContent>
      </Card>
      {result.rows.length === 0 ? (
        <EmptyState
          icon={ReceiptIcon}
          title={filtered ? "No sales match" : "No sales yet"}
          description={filtered ? "Try other words or clear the filters." : "Sales completed at the POS appear here."}
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Invoice</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="hidden md:table-cell">Paid by</TableHead>
                <TableHead className="hidden lg:table-cell">Cashier</TableHead>
                <TableHead className="hidden sm:table-cell">Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((s) => (
                <TableRow key={s.id} className={`relative ${s.status === "VOIDED" ? "text-muted-foreground" : ""}`}>
                  <TableCell>
                    <Link href={`/sales/${s.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                      {s.invoiceNumber}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {s._count.items} {s._count.items === 1 ? "product" : "products"}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-56 truncate">{saleCustomerName(s)}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <SaleStatusBadge status={s.status} />
                      {s.status === "COMPLETED" && s.paymentStatus !== "PAID" && <PaymentStatusBadge status={s.paymentStatus} overdue={s.overdue} />}
                      {s._count.returns > 0 && <span className="text-xs text-muted-foreground">{s._count.returns === 1 ? "1 return" : `${s._count.returns} returns`}</span>}
                    </div>
                  </TableCell>
                  <TableCell className={`text-right tabular-nums ${s.status === "VOIDED" ? "line-through" : ""}`}>
                    {formatAmount(s.grandTotal)}
                    {!s.returnedAmount.isZero() && <div className="text-xs text-muted-foreground no-underline">−{formatAmount(s.returnedAmount)} returned</div>}
                    {Number(s.amountDue) > 0 && <div className={`text-xs ${s.overdue ? "text-destructive" : "text-muted-foreground"}`}>{formatAmount(s.amountDue)} owed</div>}
                  </TableCell>
                  <TableCell className="hidden text-sm md:table-cell">{s.paymentMethods.join(", ") || "—"}</TableCell>
                  <TableCell className="hidden text-sm lg:table-cell">{s.soldBy.fullName}</TableCell>
                  <TableCell className="hidden text-sm whitespace-nowrap sm:table-cell">{formatDateTime(s.soldAt, localization.timezone)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/sales" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
