import type { Metadata } from "next";
import Link from "next/link";
import { HistoryIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { MovementsTable } from "@/components/inventory/movements-table";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { ACTIVE_MOVEMENT_TYPES, MOVEMENT_TYPE_LABELS } from "@/lib/inventory/labels";
import { movementListQuery } from "@/lib/validations/inventory";
import { getStockLocations, listMovements } from "@/services/inventory.service";
import { getSetting } from "@/services/settings.service";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: "Stock movements" };

export default async function MovementsPage({ searchParams }: PageProps<"/inventory/movements">) {
  const user = await requirePageUser();
  if (!can(user, "inventory.view")) return <AccessDenied />;

  const params = await searchParams;
  const parsed = movementListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : movementListQuery.parse({});
  const [result, locations, localization, product] = await Promise.all([
    listMovements(user, query),
    getStockLocations(),
    getSetting("localization"),
    query.productId ? prisma.product.findUnique({ where: { id: query.productId }, select: { id: true, sku: true, name: true } }) : null,
  ]);
  keepPageInRange("/inventory/movements", params, result);
  const filtered = !!(query.q || query.type || query.locationId || query.productId);

  return (
    <>
      <PageHeader title="Stock movements" description="Every change to stock, newest first. This history can't be edited." />
      {product && (
        <div className="mb-3 flex items-center gap-2 text-sm">
          Stock card of
          <Badge variant="secondary" asChild>
            <Link href={`/products/${product.id}?tab=stock`}>
              {product.sku} {product.name}
            </Link>
          </Badge>
          <Link href="/inventory/movements" className="inline-flex items-center gap-1 text-muted-foreground hover:underline">
            <XIcon className="size-3" aria-hidden /> Show all products
          </Link>
        </div>
      )}
      <Toolbar>
        <SearchInput placeholder="Product name or SKU…" />
        <FilterSelect
          param="type"
          label="Movement"
          allLabel="All movements"
          options={ACTIVE_MOVEMENT_TYPES.map((t) => ({ value: t, label: MOVEMENT_TYPE_LABELS[t] }))}
        />
        <FilterSelect
          param="locationId"
          label="Location"
          allLabel="All locations"
          options={[locations.main, locations.damaged].map((l) => ({ value: l.id, label: l.name }))}
        />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState
          icon={HistoryIcon}
          title={filtered ? "No movements match" : "No stock movements yet"}
          description={filtered ? "Try other words or clear the filters." : "Movements appear when opening stock, adjustments, purchases or sales are posted."}
        />
      ) : (
        <MovementsTable rows={result.rows} timezone={localization.timezone} showCost={can(user, "products.view_cost")} />
      )}
      <TablePagination basePath="/inventory/movements" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
