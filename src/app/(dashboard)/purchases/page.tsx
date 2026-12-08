import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, ShoppingCartIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { PaymentStatusBadge, PurchaseStatusBadge } from "@/components/purchases/status-badges";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { PAYMENT_FILTER_OPTIONS, PURCHASE_STATUS_OPTIONS } from "@/lib/purchases/labels";
import { purchaseListQuery } from "@/lib/validations/purchases";
import { listPurchases } from "@/services/purchase.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Purchases" };

export default async function PurchasesPage({ searchParams }: PageProps<"/purchases">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.view")) return <AccessDenied />;

  const params = await searchParams;
  const parsed = purchaseListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : purchaseListQuery.parse({});
  const [result, localization] = await Promise.all([listPurchases(user, query), getSetting("localization")]);
  keepPageInRange("/purchases", params, result);
  const canManage = can(user, "purchases.manage");
  const filtered = !!(query.q || query.status || query.payment || query.supplierId);

  return (
    <>
      <PageHeader
        title="Purchases"
        description="Goods bought from suppliers. A draft changes nothing; receiving it adds the stock and the amount owed."
        actions={
          canManage ? (
            <Button asChild>
              <Link href="/purchases/new">
                <PlusIcon /> New purchase
              </Link>
            </Button>
          ) : undefined
        }
      />
      <Toolbar>
        <SearchInput placeholder="PO number, invoice or supplier…" />
        <FilterSelect param="status" label="Status" allLabel="All statuses" options={PURCHASE_STATUS_OPTIONS} />
        <FilterSelect param="payment" label="Payment" allLabel="Any payment" options={PAYMENT_FILTER_OPTIONS} />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState
          icon={ShoppingCartIcon}
          title={filtered ? "No purchases match" : "No purchases yet"}
          description={filtered ? "Try other words or clear the filters." : canManage ? "Enter a supplier's invoice as a new purchase." : undefined}
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="hidden text-right md:table-cell">Still owed</TableHead>
                <TableHead className="hidden lg:table-cell">Due</TableHead>
                <TableHead className="hidden sm:table-cell">Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((p) => (
                <TableRow key={p.id} className="relative">
                  <TableCell>
                    <Link href={`/purchases/${p.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                      {p.purchaseNumber}
                    </Link>
                    {p.supplierInvoiceNumber && <div className="text-xs text-muted-foreground">Inv. {p.supplierInvoiceNumber}</div>}
                  </TableCell>
                  <TableCell className="max-w-56 truncate">{p.supplier.name}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <PurchaseStatusBadge status={p.status} />
                      {p.status === "RECEIVED" && <PaymentStatusBadge status={p.paymentStatus} overdue={p.overdue} />}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatAmount(p.grandTotal)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{p.status === "RECEIVED" ? formatAmount(p.amountDue) : "—"}</TableCell>
                  <TableCell className={`hidden text-sm lg:table-cell ${p.overdue ? "font-medium text-destructive" : ""}`}>
                    {p.dueDate && p.status === "RECEIVED" ? formatDateOnly(p.dueDate) : "—"}
                  </TableCell>
                  <TableCell className="hidden text-sm whitespace-nowrap sm:table-cell">
                    {formatDateTime(p.receivedAt ?? p.createdAt, localization.timezone)}
                    <div className="text-xs text-muted-foreground">{p.receivedAt ? "received" : "created"}</div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/purchases" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
