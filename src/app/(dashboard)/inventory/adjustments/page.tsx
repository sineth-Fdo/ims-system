import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardListIcon, PlusIcon } from "lucide-react";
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
import { formatDateTime } from "@/lib/dates";
import { ADJUSTMENT_TYPE_INFO, ADJUSTMENT_TYPE_OPTIONS } from "@/lib/inventory/labels";
import { adjustmentListQuery } from "@/lib/validations/inventory";
import { listAdjustments } from "@/services/stock-adjustment.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Stock adjustments" };

export default async function AdjustmentsPage({ searchParams }: PageProps<"/inventory/adjustments">) {
  const user = await requirePageUser();
  if (!can(user, "inventory.view")) return <AccessDenied />;

  const params = await searchParams;
  const parsed = adjustmentListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : adjustmentListQuery.parse({});
  const [result, localization] = await Promise.all([listAdjustments(user, query), getSetting("localization")]);
  keepPageInRange("/inventory/adjustments", params, result);
  const canAdjust = can(user, "inventory.adjust");
  const filtered = !!(query.q || query.type);

  return (
    <>
      <PageHeader
        title="Stock adjustments"
        description="Opening stock, counts, damage, losses and write-offs. Posted adjustments can't be edited; post a new one to correct a mistake."
        actions={
          canAdjust ? (
            <Button asChild>
              <Link href="/inventory/adjustments/new">
                <PlusIcon /> New adjustment
              </Link>
            </Button>
          ) : undefined
        }
      />
      <Toolbar>
        <SearchInput placeholder="ADJ number, reason or product…" />
        <FilterSelect param="type" label="Type" allLabel="All types" options={ADJUSTMENT_TYPE_OPTIONS} />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState
          icon={ClipboardListIcon}
          title={filtered ? "No adjustments match" : "No adjustments yet"}
          description={filtered ? "Try other words or clear the filters." : canAdjust ? "Start by entering opening stock for your products." : undefined}
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="hidden md:table-cell">Reason</TableHead>
                <TableHead className="text-right">Products</TableHead>
                <TableHead className="hidden lg:table-cell">By</TableHead>
                <TableHead>Posted</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((a) => (
                <TableRow key={a.id} className="relative">
                  <TableCell>
                    <Link href={`/inventory/adjustments/${a.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                      {a.adjustmentNumber}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{ADJUSTMENT_TYPE_INFO[a.type].label}</Badge>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {a.toLocation ? `${a.location.name} → ${a.toLocation.name}` : a.location.name}
                    </div>
                  </TableCell>
                  <TableCell className="hidden max-w-80 truncate md:table-cell" title={a.reason}>
                    {a.reason}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{a._count.items}</TableCell>
                  <TableCell className="hidden lg:table-cell">{a.createdBy.fullName}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{formatDateTime(a.postedAt, localization.timezone)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/inventory/adjustments" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
