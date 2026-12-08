import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SaleStatusBadge } from "@/components/sales/status-badges";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { ActiveBadge } from "@/components/shared/status-badge";
import { EditCustomerButton } from "@/components/parties/party-dialogs";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateTime } from "@/lib/dates";
import { formatAmount, formatMoney } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { getCustomer } from "@/services/customer.service";
import { getAllSettings } from "@/services/settings.service";
import { listSales } from "@/services/sale.service";

export const metadata: Metadata = { title: "Customer" };

export default async function CustomerPage({ params }: PageProps<"/customers/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "customers.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [customer, settings, sales] = await Promise.all([
    getCustomer(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getAllSettings(),
    can(user, "sales.view") ? listSales(user, { page: 1, pageSize: 10, customerId: id.data }) : null,
  ]);
  const { timezone, currency } = settings.localization;

  return (
    <>
      <PageHeader
        title={customer.name}
        description={customer.code}
        actions={
          can(user, "customers.manage") ? (
            <EditCustomerButton
              customer={{
                id: customer.id,
                name: customer.name,
                phone: customer.phone,
                email: customer.email,
                address: customer.address,
                creditLimit: customer.creditLimit?.toFixed(2) ?? null,
                creditDays: customer.creditDays,
                notes: customer.notes,
                isActive: customer.isActive,
              }}
            />
          ) : undefined
        }
      />
      <Card>
        <CardContent>
          <DetailList
            items={[
              { label: "Code", value: <span className="font-mono">{customer.code}</span> },
              { label: "Status", value: <ActiveBadge active={customer.isActive} /> },
              { label: "Phone", value: customer.phone && <a href={`tel:${customer.phone}`} className="underline">{customer.phone}</a> },
              { label: "Email", value: customer.email && <a href={`mailto:${customer.email}`} className="underline">{customer.email}</a> },
              { label: "Credit limit", value: customer.creditLimit ? formatMoney(customer.creditLimit, currency) : "No credit allowed" },
              {
                label: "Credit days",
                value: customer.creditDays != null ? `${customer.creditDays} days` : `Shop default (${settings.sales.defaultCreditDays} days)`,
              },
              { label: "Address", value: customer.address && <span className="whitespace-pre-line">{customer.address}</span> },
              { label: "Notes", value: customer.notes && <span className="whitespace-pre-line">{customer.notes}</span> },
              {
                label: "Added",
                value: `${formatDateTime(customer.createdAt, timezone)}${customer.createdBy ? ` by ${customer.createdBy.fullName}` : ""}`,
              },
            ]}
          />
          <p className="mt-6 text-sm text-muted-foreground">Balance and statement appear here once customer credit accounts are set up.</p>
        </CardContent>
      </Card>
      {sales && (
        <Card className="mt-6">
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <CardTitle className="text-base">
              Sales{" "}
              <span className="text-sm font-normal text-muted-foreground">
                · {sales.summary.count} completed · {formatMoney(sales.summary.net, currency)} after returns
              </span>
            </CardTitle>
            {sales.total > sales.rows.length && (
              <Link href={`/sales?customerId=${customer.id}`} className="text-sm underline">
                See all {sales.total}
              </Link>
            )}
          </CardHeader>
          <CardContent>
            {sales.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No sales to this customer yet.</p>
            ) : (
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="hidden sm:table-cell">Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sales.rows.map((s) => (
                      <TableRow key={s.id} className="relative">
                        <TableCell>
                          <Link href={`/sales/${s.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                            {s.invoiceNumber}
                          </Link>
                        </TableCell>
                        <TableCell>
                          <SaleStatusBadge status={s.status} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatAmount(s.grandTotal)}
                          {!s.returnedAmount.isZero() && <div className="text-xs text-muted-foreground">−{formatAmount(s.returnedAmount)} returned</div>}
                        </TableCell>
                        <TableCell className="hidden text-sm whitespace-nowrap sm:table-cell">{formatDateTime(s.soldAt, timezone)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}
