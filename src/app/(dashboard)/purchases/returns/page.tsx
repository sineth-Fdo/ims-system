import type { Metadata } from "next";
import Link from "next/link";
import { Undo2Icon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatDateTime } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { purchaseReturnListQuery } from "@/lib/validations/purchases";
import { listPurchaseReturns } from "@/services/purchase-return.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Returns to suppliers" };

export default async function PurchaseReturnsPage({ searchParams }: PageProps<"/purchases/returns">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = purchaseReturnListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : purchaseReturnListQuery.parse({});
  const [result, localization] = await Promise.all([listPurchaseReturns(user, query), getSetting("localization")]);
  keepPageInRange("/purchases/returns", params, result);
  const filtered = !!(query.q || query.supplierId);

  return (
    <>
      <PageHeader title="Returns to suppliers" description="Goods sent back to suppliers. Start a return from the purchase the goods came on." />
      <Toolbar>
        <SearchInput placeholder="PR number, PO number, reason or supplier…" />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState icon={Undo2Icon} title={filtered ? "No returns match" : "No returns yet"} description={filtered ? "Try other words." : undefined} />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead className="hidden md:table-cell">Purchase</TableHead>
                <TableHead className="hidden lg:table-cell">Reason</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((r) => (
                <TableRow key={r.id} className="relative">
                  <TableCell>
                    <Link href={`/purchases/returns/${r.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                      {r.returnNumber}
                    </Link>
                    <div className="text-xs text-muted-foreground">from {r.location.name.toLowerCase()}</div>
                  </TableCell>
                  <TableCell className="max-w-56 truncate">{r.supplier.name}</TableCell>
                  <TableCell className="hidden font-mono md:table-cell">{r.purchase.purchaseNumber}</TableCell>
                  <TableCell className="hidden max-w-64 truncate lg:table-cell" title={r.reason}>
                    {r.reason}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(r.totalAmount)}
                    {!r.refundAmount.isZero() && <div className="text-xs text-muted-foreground">{formatAmount(r.refundAmount)} refunded</div>}
                  </TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{formatDateTime(r.createdAt, localization.timezone)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/purchases/returns" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
