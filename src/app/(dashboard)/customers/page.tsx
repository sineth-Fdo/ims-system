import type { Metadata } from "next";
import Link from "next/link";
import { ContactIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { ActiveBadge } from "@/components/shared/status-badge";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { AddCustomerButton } from "@/components/parties/party-dialogs";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatAmount } from "@/lib/money";
import { partyListQuery } from "@/lib/validations/parties";
import { listCustomers } from "@/services/customer.service";

export const metadata: Metadata = { title: "Customers" };

export default async function CustomersPage({ searchParams }: PageProps<"/customers">) {
  const user = await requirePageUser();
  if (!can(user, "customers.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = partyListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : partyListQuery.parse({});
  const result = await listCustomers(user, query);
  keepPageInRange("/customers", params, result);

  return (
    <>
      <PageHeader
        title="Customers"
        description="Regular and credit customers. Walk-in customers don't need a record."
        actions={can(user, "customers.manage") ? <AddCustomerButton /> : undefined}
      />
      <Toolbar>
        <SearchInput placeholder="Name, code or phone…" />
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
        <EmptyState icon={ContactIcon} title="No customers found" description={query.q ? "Try a different search." : undefined} />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead className="hidden text-right md:table-cell">Credit limit</TableHead>
                <TableHead className="text-right">Owes</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((c) => (
                <TableRow key={c.id} className={c.isActive ? "relative" : "relative text-muted-foreground"}>
                  <TableCell>
                    <Link href={`/customers/${c.id}`} className="font-medium after:absolute after:inset-0 hover:underline">
                      {c.name}
                    </Link>
                    <div className="font-mono text-xs text-muted-foreground">{c.code}</div>
                  </TableCell>
                  <TableCell>{c.phone ?? "—"}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{c.creditLimit ? formatAmount(c.creditLimit) : "No credit"}</TableCell>
                  <TableCell className={`text-right tabular-nums ${Number(c.balance) > 0 ? "font-medium" : "text-muted-foreground"}`}>
                    {Number(c.balance) !== 0 ? formatAmount(c.balance) : "—"}
                  </TableCell>
                  <TableCell>
                    <ActiveBadge active={c.isActive} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/customers" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
