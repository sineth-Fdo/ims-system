import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PlusIcon, WalletIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { ActiveBadge } from "@/components/shared/status-badge";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { EditSupplierButton } from "@/components/parties/party-dialogs";
import { OpeningBalanceButton } from "@/components/purchases/opening-balance-button";
import { PaymentStatusBadge, PurchaseStatusBadge } from "@/components/purchases/status-badges";
import { SupplierLedgerTable } from "@/components/purchases/supplier-ledger-table";
import { VoidButton } from "@/components/purchases/void-button";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime, localDateString } from "@/lib/dates";
import { dec, formatAmount, formatMoney } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { supplierLedgerQuery } from "@/lib/validations/purchases";
import { getSupplier } from "@/services/supplier.service";
import { getSupplierAccount, listSupplierLedger } from "@/services/supplier-account.service";
import { listPurchases } from "@/services/purchase.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Supplier" };

const TABS = ["details", "account", "purchases"] as const;

export default async function SupplierPage({ params, searchParams }: PageProps<"/suppliers/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "suppliers.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const query = await searchParams;
  const canSeeAccount = can(user, "purchases.view");
  const ledgerQuery = supplierLedgerQuery.safeParse(query);
  const [supplier, localization, account, ledger, purchases] = await Promise.all([
    getSupplier(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("localization"),
    canSeeAccount ? getSupplierAccount(user, id.data) : Promise.resolve(null),
    canSeeAccount ? listSupplierLedger(user, id.data, ledgerQuery.success ? ledgerQuery.data : { page: 1, pageSize: 20 }) : Promise.resolve(null),
    canSeeAccount ? listPurchases(user, { page: 1, pageSize: 10, supplierId: id.data }) : Promise.resolve(null),
  ]);
  if (ledger) keepPageInRange(`/suppliers/${id.data}`, { ...query, tab: "account" }, ledger);
  const requested = String(query.tab ?? "");
  const tab = (TABS as readonly string[]).includes(requested) && (requested === "details" || canSeeAccount) ? requested : "details";
  const tz = localization.timezone;
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, localization.currency);
  const canPay = can(user, "supplier_payments.manage");
  const canBuy = can(user, "purchases.manage") && supplier.isActive;
  const opening = account?.openingBalance ?? null;

  return (
    <>
      <PageHeader
        title={supplier.name}
        description={supplier.code}
        actions={
          <>
            {canBuy && (
              <Button variant="outline" asChild>
                <Link href={`/purchases/new?supplierId=${supplier.id}`}>
                  <PlusIcon /> New purchase
                </Link>
              </Button>
            )}
            {canPay && account && dec(account.balance).gt(0) && (
              <Button variant="outline" asChild>
                <Link href={`/purchases/payments/new?supplierId=${supplier.id}`}>
                  <WalletIcon /> Record payment
                </Link>
              </Button>
            )}
            {can(user, "suppliers.manage") && (
              <EditSupplierButton
                supplier={{
                  id: supplier.id,
                  name: supplier.name,
                  contactPerson: supplier.contactPerson,
                  phone: supplier.phone,
                  email: supplier.email,
                  address: supplier.address,
                  paymentTermsDays: supplier.paymentTermsDays,
                  notes: supplier.notes,
                  isActive: supplier.isActive,
                }}
              />
            )}
          </>
        }
      />

      {account && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <CardDescription>You owe</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{money(account.balance)}</CardTitle>
              <p className="text-xs text-muted-foreground">{account.openBills} unpaid bills</p>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>Overdue</CardDescription>
              <CardTitle className={`text-2xl tabular-nums ${dec(account.overdueAmount).gt(0) ? "text-destructive" : ""}`}>{money(account.overdueAmount)}</CardTitle>
              <p className="text-xs text-muted-foreground">{account.overdueBills} bills past their due date</p>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>Bought (after returns)</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{money(account.purchasedTotal)}</CardTitle>
              <p className="text-xs text-muted-foreground">{account.purchasesReceived} purchases received</p>
            </CardHeader>
          </Card>
        </div>
      )}

      <Tabs defaultValue={tab}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="details">Details</TabsTrigger>
          {canSeeAccount && <TabsTrigger value="account">Account statement</TabsTrigger>}
          {canSeeAccount && <TabsTrigger value="purchases">Purchases ({purchases?.total ?? 0})</TabsTrigger>}
        </TabsList>

        <TabsContent value="details">
          <Card>
            <CardContent>
              <DetailList
                items={[
                  { label: "Code", value: <span className="font-mono">{supplier.code}</span> },
                  { label: "Status", value: <ActiveBadge active={supplier.isActive} /> },
                  { label: "Contact person", value: supplier.contactPerson },
                  { label: "Phone", value: supplier.phone && <a href={`tel:${supplier.phone}`} className="underline">{supplier.phone}</a> },
                  { label: "Email", value: supplier.email && <a href={`mailto:${supplier.email}`} className="underline">{supplier.email}</a> },
                  { label: "Payment terms", value: supplier.paymentTermsDays != null ? `${supplier.paymentTermsDays} days` : null },
                  { label: "Address", value: supplier.address && <span className="whitespace-pre-line">{supplier.address}</span> },
                  { label: "Notes", value: supplier.notes && <span className="whitespace-pre-line">{supplier.notes}</span> },
                  {
                    label: "Added",
                    value: `${formatDateTime(supplier.createdAt, tz)}${supplier.createdBy ? ` by ${supplier.createdBy.fullName}` : ""}`,
                  },
                ]}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {account && ledger && (
          <TabsContent value="account" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Opening balance</CardTitle>
                <CardDescription>What the shop owed this supplier before using the system.</CardDescription>
              </CardHeader>
              <CardContent>
                {opening ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                    <span>
                      <span className="font-medium tabular-nums">{money(opening.amount)}</span> as of {formatDateOnly(opening.asOfDate)}
                      {dec(opening.paidAmount).gt(0) && <span className="text-muted-foreground"> · {formatAmount(opening.paidAmount)} paid</span>}
                      <span className="text-muted-foreground"> · entered by {opening.createdBy.fullName}</span>
                      {opening.notes && <span className="block text-muted-foreground">{opening.notes}</span>}
                    </span>
                    {canPay && dec(opening.paidAmount).isZero() && (
                      <VoidButton
                        size="sm"
                        url={`/api/suppliers/opening-balances/${opening.id}/void`}
                        label="Void"
                        title="Void the opening balance?"
                        description="Use this if the amount was wrong. It stays on the statement as voided, and you can enter the right amount afterwards."
                        done="Opening balance voided."
                      />
                    )}
                  </div>
                ) : canPay ? (
                  <OpeningBalanceButton supplierId={supplier.id} supplierName={supplier.name} today={localDateString(new Date(), tz)} />
                ) : (
                  <p className="text-sm text-muted-foreground">None entered.</p>
                )}
              </CardContent>
            </Card>
            {ledger.rows.length === 0 ? (
              <EmptyState title="No entries yet" description="Received purchases, payments and returns appear here." />
            ) : (
              <>
                <SupplierLedgerTable rows={ledger.rows} timeZone={tz} />
                <TablePagination basePath={`/suppliers/${supplier.id}`} params={{ ...query, tab: "account" }} page={ledger.page} pageSize={ledger.pageSize} total={ledger.total} />
              </>
            )}
          </TabsContent>
        )}

        {purchases && (
          <TabsContent value="purchases" className="space-y-3">
            {purchases.rows.length === 0 ? (
              <EmptyState title="No purchases from this supplier yet" />
            ) : (
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Number</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">Still owed</TableHead>
                      <TableHead className="hidden md:table-cell">Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {purchases.rows.map((p) => (
                      <TableRow key={p.id} className="relative">
                        <TableCell>
                          <Link href={`/purchases/${p.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                            {p.purchaseNumber}
                          </Link>
                          {p.supplierInvoiceNumber && <div className="text-xs text-muted-foreground">Inv. {p.supplierInvoiceNumber}</div>}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            <PurchaseStatusBadge status={p.status} />
                            {p.status === "RECEIVED" && <PaymentStatusBadge status={p.paymentStatus} overdue={p.overdue} />}
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatAmount(p.grandTotal)}</TableCell>
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">{p.status === "RECEIVED" ? formatAmount(p.amountDue) : "—"}</TableCell>
                        <TableCell className="hidden text-sm whitespace-nowrap md:table-cell">{formatDateTime(p.receivedAt ?? p.createdAt, tz)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            {purchases.total > purchases.rows.length && (
              <Link href={`/purchases?supplierId=${supplier.id}`} className="text-sm underline">
                See all {purchases.total} purchases
              </Link>
            )}
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}
