import type { Metadata } from "next";
import Link from "next/link";
import { PackageCheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { OpeningStockForm } from "@/components/inventory/opening-stock-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { openingCandidatesQuery } from "@/lib/validations/inventory";
import { getStockLocations, listOpeningCandidates } from "@/services/inventory.service";
import { listBrandOptions } from "@/services/brand.service";
import { listCategoryOptions } from "@/services/category.service";

export const metadata: Metadata = { title: "Opening stock" };

export default async function OpeningStockPage({ searchParams }: PageProps<"/inventory/opening-stock">) {
  const user = await requirePageUser();
  if (!can(user, "inventory.adjust")) return <AccessDenied message="You need the 'adjust stock' permission to enter opening stock." />;

  const params = await searchParams;
  // 50 rows per page by default: enough to type a shelf's worth of stock in one go.
  const parsed = openingCandidatesQuery.safeParse({ pageSize: "50", ...params });
  const query = parsed.success ? parsed.data : openingCandidatesQuery.parse({ pageSize: "50" });
  const [result, categories, brands, locations] = await Promise.all([
    listOpeningCandidates(user, query),
    listCategoryOptions(user, query.categoryId),
    listBrandOptions(user, query.brandId),
    getStockLocations(),
  ]);
  keepPageInRange("/inventory/opening-stock", params, result);
  const filtered = !!(query.q || query.categoryId || query.brandId);

  return (
    <>
      <PageHeader
        title="Opening stock"
        description="Enter the stock you already have, for products with no stock history yet. Leave a row empty to skip it. Each product can get opening stock once; after that, use a stock count."
      />
      <Toolbar>
        <SearchInput placeholder="Name, SKU or part number…" />
        <FilterSelect param="categoryId" label="Category" allLabel="All categories" options={categories} />
        <FilterSelect param="brandId" label="Brand" allLabel="All brands" options={brands} />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState
          icon={PackageCheckIcon}
          title={filtered ? "No products match" : "Every product has stock history"}
          description={filtered ? "Try other words or clear the filters." : "Opening stock has been entered for all products. Use a stock count to correct quantities."}
          action={
            !filtered ? (
              <Button variant="outline" asChild>
                <Link href="/inventory/adjustments/new?type=COUNT_CORRECTION">New stock count</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        // Remount when the page or filters change, so typed values never attach to other products.
        <OpeningStockForm
          key={JSON.stringify(params)}
          rows={result.rows}
          canSetCost={can(user, "products.view_cost")}
          locationName={locations.main.name}
        />
      )}
      <TablePagination basePath="/inventory/opening-stock" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
