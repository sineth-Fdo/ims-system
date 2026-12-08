import type { Metadata } from "next";
import Link from "next/link";
import { PackageIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { ProductStatusBadge } from "@/components/shared/status-badge";
import { Thumbnail } from "@/components/shared/thumbnail";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { categoryLabel } from "@/lib/catalog/format";
import { formatAmount } from "@/lib/money";
import { productListQuery } from "@/lib/validations/catalog";
import { listProducts } from "@/services/product.service";
import { listBrandOptions } from "@/services/brand.service";
import { listCategoryOptions } from "@/services/category.service";
import { getStockByProduct } from "@/services/inventory.service";
import { formatQty } from "@/lib/inventory/labels";

export const metadata: Metadata = { title: "Products" };

export default async function ProductsPage({ searchParams }: PageProps<"/products">) {
  const user = await requirePageUser();
  if (!can(user, "products.view")) return <AccessDenied />;

  const params = await searchParams;
  const parsed = productListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : productListQuery.parse({});
  const [result, categories, brands] = await Promise.all([
    listProducts(user, query),
    listCategoryOptions(user, query.categoryId),
    listBrandOptions(user, query.brandId),
  ]);
  keepPageInRange("/products", params, result);
  const canManage = can(user, "products.manage");
  const showCost = can(user, "products.view_cost");
  const showStock = can(user, "inventory.view");
  const stock = showStock ? await getStockByProduct(result.rows.map((r) => r.id)) : null;
  const filtered = !!(query.q || query.categoryId || query.brandId || query.status);

  return (
    <>
      <PageHeader
        title="Products"
        description="Search by name, SKU, brand or any part number."
        actions={
          canManage ? (
            <Button asChild>
              <Link href="/products/new">
                <PlusIcon /> Add product
              </Link>
            </Button>
          ) : undefined
        }
      />
      <Toolbar>
        <SearchInput placeholder="Name, SKU or part number…" />
        <FilterSelect param="categoryId" label="Category" allLabel="All categories" options={categories} />
        <FilterSelect param="brandId" label="Brand" allLabel="All brands" options={brands} />
        <FilterSelect
          param="status"
          label="Status"
          allLabel="Not archived"
          options={[
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
            { value: "archived", label: "Archived" },
            { value: "all", label: "Everything" },
          ]}
        />
        <FilterSelect
          param="sort"
          label="Sort"
          allLabel="Sort: name"
          options={[
            { value: "sku", label: "Sort: SKU" },
            { value: "price_asc", label: "Sort: price, low to high" },
            { value: "price_desc", label: "Sort: price, high to low" },
            { value: "updated", label: "Sort: recently changed" },
          ]}
        />
      </Toolbar>

      {result.rows.length === 0 ? (
        <EmptyState
          icon={PackageIcon}
          title={filtered ? "No products match" : "No products yet"}
          description={filtered ? "Try other words or clear the filters." : canManage ? "Add your first product to start building the catalog." : undefined}
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14"><span className="sr-only">Image</span></TableHead>
                <TableHead>Product</TableHead>
                <TableHead className="hidden md:table-cell">SKU</TableHead>
                <TableHead className="hidden lg:table-cell">Category</TableHead>
                <TableHead className="text-right">Price</TableHead>
                {showStock && <TableHead className="text-right">In stock</TableHead>}
                {showCost && <TableHead className="hidden text-right xl:table-cell">Purchase price</TableHead>}
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((p) => (
                <TableRow key={p.id} className="relative">
                  <TableCell>
                    <Thumbnail path={p.images[0]?.thumbPath} alt={p.name} />
                  </TableCell>
                  <TableCell>
                    {/* The link covers the whole row (after:inset-0) so the row is one click target. */}
                    <Link href={`/products/${p.id}`} className="font-medium after:absolute after:inset-0 hover:underline">
                      {p.name}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {[p.brand?.name, p.manufacturerPartNumber].filter(Boolean).join(" · ") || "—"}
                      <span className="md:hidden"> · {p.sku}</span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden font-mono text-sm md:table-cell">{p.sku}</TableCell>
                  <TableCell className="hidden lg:table-cell">{p.category ? categoryLabel(p.category) : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(p.sellingPrice)}
                    <span className="text-xs text-muted-foreground"> /{p.unit}</span>
                  </TableCell>
                  {stock && (
                    <TableCell className={`text-right tabular-nums ${stock.get(p.id)?.main === "0" ? "text-muted-foreground" : "font-medium"}`}>
                      {formatQty(stock.get(p.id)?.main ?? "0")}
                    </TableCell>
                  )}
                  {showCost && (
                    <TableCell className="hidden text-right tabular-nums xl:table-cell">{p.purchasePrice ? formatAmount(p.purchasePrice) : "—"}</TableCell>
                  )}
                  <TableCell>
                    <ProductStatusBadge status={p.status} archivedAt={p.archivedAt} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/products" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
