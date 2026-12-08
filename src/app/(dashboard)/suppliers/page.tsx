import type { Metadata } from "next";
import Link from "next/link";
import { TruckIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { ActiveBadge } from "@/components/shared/status-badge";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { AddSupplierButton } from "@/components/parties/party-dialogs";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { partyListQuery } from "@/lib/validations/parties";
import { listSuppliers } from "@/services/supplier.service";

export const metadata: Metadata = { title: "Suppliers" };

export default async function SuppliersPage({ searchParams }: PageProps<"/suppliers">) {
  const user = await requirePageUser();
  if (!can(user, "suppliers.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = partyListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : partyListQuery.parse({});
  const result = await listSuppliers(user, query);
  keepPageInRange("/suppliers", params, result);

  return (
    <>
      <PageHeader title="Suppliers" description="Who you buy parts from." actions={can(user, "suppliers.manage") ? <AddSupplierButton /> : undefined} />
      <Toolbar>
        <SearchInput placeholder="Name, code, contact or phone…" />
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
        <EmptyState icon={TruckIcon} title="No suppliers found" description={query.q ? "Try a different search." : undefined} />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Supplier</TableHead>
                <TableHead className="hidden md:table-cell">Contact</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead className="hidden lg:table-cell">Terms</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((s) => (
                <TableRow key={s.id} className={s.isActive ? "relative" : "relative text-muted-foreground"}>
                  <TableCell>
                    <Link href={`/suppliers/${s.id}`} className="font-medium after:absolute after:inset-0 hover:underline">
                      {s.name}
                    </Link>
                    <div className="font-mono text-xs text-muted-foreground">{s.code}</div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{s.contactPerson ?? "—"}</TableCell>
                  <TableCell>{s.phone ?? "—"}</TableCell>
                  <TableCell className="hidden lg:table-cell">{s.paymentTermsDays != null ? `${s.paymentTermsDays} days` : "—"}</TableCell>
                  <TableCell>
                    <ActiveBadge active={s.isActive} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/suppliers" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
