import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardListIcon, PackagePlusIcon, WarehouseIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { StockStatusBadge } from "@/components/shared/status-badge";
import { Thumbnail } from "@/components/shared/thumbnail";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { StockCheckButton } from "@/components/inventory/stock-check-button";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatAmount, formatMoney } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { stockListQuery } from "@/lib/validations/inventory";
import { getStockSummary, listStockLevels } from "@/services/inventory.service";
import { listBrandOptions } from "@/services/brand.service";
import { listCategoryOptions } from "@/services/category.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Stock levels" };

export default async function StockLevelsPage({ searchParams }: PageProps<"/inventory">) {
  const user = await requirePageUser();
  if (!can(user, "inventory.view")) return <AccessDenied />;

  const params = await searchParams;
  const parsed = stockListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : stockListQuery.parse({});
  const [result, summary, categories, brands, localization] = await Promise.all([
    listStockLevels(user, query),
    getStockSummary(user),
    listCategoryOptions(user, query.categoryId),
    listBrandOptions(user, query.brandId),
    getSetting("localization"),
  ]);
  keepPageInRange("/inventory", params, result);
  const canAdjust = can(user, "inventory.adjust");
  const showCost = can(user, "products.view_cost");
  const filtered = !!(query.q || query.categoryId || query.brandId || query.stock);
  const filterHref = (stock: string) => `/inventory?stock=${stock}`;

  const cards = [
    { label: "Out of stock", value: summary.outOfStock, href: filterHref("out"), hint: "Active products with none on the shop floor" },
    { label: "Low stock", value: summary.lowStock, href: filterHref("low"), hint: "At or below the reorder level" },
    { label: "Damaged stock", value: summary.withDamaged, href: filterHref("damaged"), hint: "Products with units in damaged stock" },
  ];

  return (
    <>
      <PageHeader
        title="Stock levels"
        description={`Quantities on the ${result.locations.main.name.toLowerCase()} and in ${result.locations.damaged.name.toLowerCase()}. Stock changes only through adjustments, purchases and sales.`}
        actions={
          canAdjust ? (
            <>
              <StockCheckButton />
              <Button variant="outline" asChild>
                <Link href="/inventory/opening-stock">
                  <PackagePlusIcon /> Opening stock
                </Link>
              </Button>
              <Button asChild>
                <Link href="/inventory/adjustments/new">
                  <ClipboardListIcon /> New adjustment
                </Link>
              </Button>
            </>
          ) : undefined
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <Link key={c.label} href={c.href} className="rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <Card className="h-full transition-colors hover:bg-muted/50">
              <CardHeader>
                <CardDescription>{c.label}</CardDescription>
                <CardTitle className="text-2xl tabular-nums">{c.value}</CardTitle>
                <p className="text-xs text-muted-foreground">{c.hint}</p>
              </CardHeader>
            </Card>
          </Link>
        ))}
        {showCost && summary.sellableValue !== null && (
          <Card>
            <CardHeader>
              <CardDescription>Stock value (at average cost)</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{formatMoney(summary.sellableValue, localization.currency)}</CardTitle>
              <p className="text-xs text-muted-foreground">
                Plus {formatMoney(summary.damagedValue ?? "0", localization.currency)} in damaged stock
              </p>
            </CardHeader>
          </Card>
        )}
      </div>

      <Toolbar>
        <SearchInput placeholder="Name, SKU or part number…" />
        <FilterSelect
          param="stock"
          label="Stock"
          allLabel="Any stock"
          options={[
            { value: "in_stock", label: "In stock" },
            { value: "low", label: "Low stock" },
            { value: "out", label: "Out of stock" },
            { value: "damaged", label: "Has damaged stock" },
          ]}
        />
        <FilterSelect param="categoryId" label="Category" allLabel="All categories" options={categories} />
        <FilterSelect param="brandId" label="Brand" allLabel="All brands" options={brands} />
        <FilterSelect
          param="sort"
          label="Sort"
          allLabel="Sort: name"
          options={[
            { value: "sku", label: "Sort: SKU" },
            { value: "qty_asc", label: "Sort: quantity, low to high" },
            { value: "qty_desc", label: "Sort: quantity, high to low" },
            ...(showCost ? [{ value: "value_desc", label: "Sort: stock value" }] : []),
          ]}
        />
      </Toolbar>

      {result.rows.length === 0 ? (
        <EmptyState
          icon={WarehouseIcon}
          title={filtered ? "No products match" : "No products yet"}
          description={filtered ? "Try other words or clear the filters." : "Add products to the catalog, then enter their opening stock."}
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14"><span className="sr-only">Image</span></TableHead>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">{result.locations.main.name}</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Reorder at</TableHead>
                <TableHead className="hidden text-right md:table-cell">{result.locations.damaged.name}</TableHead>
                {showCost && <TableHead className="hidden text-right lg:table-cell">Avg. cost</TableHead>}
                {showCost && <TableHead className="hidden text-right lg:table-cell">Value</TableHead>}
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((r) => (
                <TableRow key={r.id} className="relative">
                  <TableCell>
                    <Thumbnail path={r.thumbPath} alt={r.name} />
                  </TableCell>
                  <TableCell>
                    <Link href={`/products/${r.id}?tab=stock`} className="font-medium after:absolute after:inset-0 hover:underline">
                      {r.name}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      <span className="font-mono">{r.sku}</span>
                      {[r.brand, r.manufacturerPartNumber].filter(Boolean).map((v) => ` · ${v}`)}
                      {r.status === "INACTIVE" && " · inactive"}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatQty(r.mainQuantity)} <span className="text-xs font-normal text-muted-foreground">{r.unit}</span>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums text-muted-foreground sm:table-cell">{formatQty(r.reorderLevel)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{r.damagedQuantity === "0" ? "—" : formatQty(r.damagedQuantity)}</TableCell>
                  {showCost && <TableCell className="hidden text-right tabular-nums lg:table-cell">{r.mainAverageCost ? formatAmount(r.mainAverageCost) : "—"}</TableCell>}
                  {showCost && <TableCell className="hidden text-right tabular-nums lg:table-cell">{r.mainValue ? formatAmount(r.mainValue) : "—"}</TableCell>}
                  <TableCell>
                    <StockStatusBadge status={r.stockStatus} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/inventory" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
