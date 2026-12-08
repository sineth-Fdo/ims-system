import type { Metadata } from "next";
import Link from "next/link";
import { Undo2Icon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { DateRangeFilter, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatDateTime, shopPeriods } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { saleCustomerName } from "@/lib/sales/labels";
import { salesReturnListQuery } from "@/lib/validations/sales";
import { listSalesReturns } from "@/services/sales-return.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Customer returns" };

export default async function SalesReturnsPage({ searchParams }: PageProps<"/sales/returns">) {
  const user = await requirePageUser();
  if (!can(user, "sales.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = salesReturnListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : salesReturnListQuery.parse({});
  const [result, localization] = await Promise.all([listSalesReturns(user, query), getSetting("localization")]);
  keepPageInRange("/sales/returns", params, result);
  const filtered = !!(query.q || query.customerId || query.from || query.to);

  return (
    <>
      <PageHeader title="Customer returns" description="Goods customers brought back. Start a return from the sale the goods were bought on." />
      <Toolbar>
        <SearchInput placeholder="SR number, invoice, reason or customer…" />
        <DateRangeFilter {...shopPeriods(localization.timezone)} />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState
          icon={Undo2Icon}
          title={filtered ? "No returns match" : "No customer returns yet"}
          description={filtered ? "Try other words or another date range." : "Open a sale and choose Return goods."}
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead className="hidden md:table-cell">Sale</TableHead>
                <TableHead className="hidden lg:table-cell">Reason</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead className="hidden sm:table-cell">Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((r) => (
                <TableRow key={r.id} className="relative">
                  <TableCell>
                    <Link href={`/sales/returns/${r.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                      {r.returnNumber}
                    </Link>
                    <div className="text-xs text-muted-foreground">by {r.createdBy.fullName}</div>
                  </TableCell>
                  <TableCell className="max-w-56 truncate">{saleCustomerName({ customer: r.customer, walkInName: r.sale.walkInName })}</TableCell>
                  <TableCell className="hidden font-mono md:table-cell">{r.sale.invoiceNumber}</TableCell>
                  <TableCell className="hidden max-w-64 truncate lg:table-cell" title={r.reason}>
                    {r.reason}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(r.totalAmount)}
                    {!r.refundAmount.isZero() && <div className="text-xs text-muted-foreground">refunded by {r.refundMethod?.name}</div>}
                  </TableCell>
                  <TableCell className="hidden text-sm whitespace-nowrap sm:table-cell">{formatDateTime(r.createdAt, localization.timezone)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/sales/returns" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
