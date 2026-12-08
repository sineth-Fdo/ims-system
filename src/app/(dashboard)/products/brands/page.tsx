import type { Metadata } from "next";
import { TagIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { ActiveBadge } from "@/components/shared/status-badge";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { AddBrandButton, BrandRowActions } from "@/components/catalog/brand-actions";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { brandListQuery } from "@/lib/validations/catalog";
import { listBrands } from "@/services/brand.service";

export const metadata: Metadata = { title: "Brands" };

export default async function BrandsPage({ searchParams }: PageProps<"/products/brands">) {
  const user = await requirePageUser();
  if (!can(user, "products.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = brandListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : brandListQuery.parse({});
  const result = await listBrands(user, query);
  keepPageInRange("/products/brands", params, result);
  const canManage = can(user, "products.manage");

  return (
    <>
      <PageHeader title="Brands" description="Part makers: genuine and aftermarket." actions={canManage ? <AddBrandButton /> : undefined} />
      <Toolbar>
        <SearchInput placeholder="Search brands…" />
        <FilterSelect
          param="status"
          label="Status"
          allLabel="Any status"
          options={[
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]}
        />
      </Toolbar>
      {result.rows.length === 0 ? (
        <EmptyState icon={TagIcon} title="No brands found" description={query.q ? "Try a different search." : "Add the brands you stock."} />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Brand</TableHead>
                <TableHead className="text-right">Products</TableHead>
                <TableHead>Status</TableHead>
                {canManage && <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((brand) => (
                <TableRow key={brand.id} className={brand.isActive ? undefined : "text-muted-foreground"}>
                  <TableCell className="font-medium">{brand.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{brand.productCount}</TableCell>
                  <TableCell>
                    <ActiveBadge active={brand.isActive} />
                  </TableCell>
                  {canManage && (
                    <TableCell>
                      <BrandRowActions brand={brand} />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/products/brands" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
