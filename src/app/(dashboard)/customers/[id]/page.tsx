import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BanknoteIcon, PrinterIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PaymentStatusBadge } from "@/components/purchases/status-badges";
import { VoidButton } from "@/components/purchases/void-button";
import { CustomerOpeningBalanceButton } from "@/components/sales/customer-opening-balance-button";
import { CustomerStatementTable } from "@/components/sales/customer-statement-table";
import { SaleStatusBadge } from "@/components/sales/status-badges";
import { PageHeader } from "@/components/shared/page-header";
import { PendingSubmitButton } from "@/components/shared/pending-submit-button";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { ActiveBadge } from "@/components/shared/status-badge";
import { EditCustomerButton } from "@/components/parties/party-dialogs";
import { DatePickerInput } from "@/components/forms/date-picker";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime, localDateString } from "@/lib/dates";
import { dec, formatAmount, formatMoney } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { customerStatementQuery } from "@/lib/validations/credit";
import { getCustomer } from "@/services/customer.service";
import { getCustomerAccount, getCustomerStatement } from "@/services/customer-account.service";
import { getCustomerOpenInvoices, listCustomerPayments } from "@/services/customer-payment.service";
import { getAllSettings } from "@/services/settings.service";
import { listSales } from "@/services/sale.service";

export const metadata: Metadata = { title: "Customer" };

const TABS = ["details", "account", "invoices", "sales", "payments"] as const;

export default async function CustomerPage({ params, searchParams }: PageProps<"/customers/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "customers.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const query = await searchParams;
  const statementQuery = customerStatementQuery.safeParse(query);
  const notFoundToPage = (e: unknown) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  };
  const [customer, settings, account, statement, open, payments, sales] = await Promise.all([
    getCustomer(user, id.data).catch(notFoundToPage),
    getAllSettings(),
    getCustomerAccount(user, id.data).catch(notFoundToPage),
    getCustomerStatement(user, id.data, statementQuery.success ? statementQuery.data : {}).catch(notFoundToPage),
    getCustomerOpenInvoices(user, id.data).catch(notFoundToPage),
    listCustomerPayments(user, { page: 1, pageSize: 20, customerId: id.data }),
    can(user, "sales.view") ? listSales(user, { page: 1, pageSize: 10, customerId: id.data }) : null,
  ]);
  const { timezone: tz, currency } = settings.localization;
  const today = localDateString(new Date(), tz);
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, currency);
  const requested = String(query.tab ?? "");
  const tab = (TABS as readonly string[]).includes(requested) && (requested !== "sales" || sales) ? requested : "details";
  const owes = dec(account.balance).gt(0);
  const canReceive = can(user, "customer_payments.manage");
  const canAdjust = can(user, "credit.adjust");
  const opening = account.openingBalance;
  const statementParams = new URLSearchParams({ from: statement.from, to: statement.to }).toString();

  return (
    <>
      <PageHeader
        title={customer.name}
        description={customer.code}
        actions={
          <>
            {owes && canReceive && (
              <Button asChild>
                <Link href={`/sales/payments/new?customerId=${customer.id}`}>
                  <BanknoteIcon /> Receive payment
                </Link>
              </Button>
            )}
            <Button variant="outline" asChild>
              <a href={`/customers/${customer.id}/statement?${statementParams}`} target="_blank" rel="noopener">
                <PrinterIcon /> Statement
              </a>
            </Button>
            {can(user, "customers.manage") && (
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
            )}
          </>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardDescription>Owes</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{money(account.balance)}</CardTitle>
            <p className="text-xs text-muted-foreground">
              {account.openInvoices} unpaid {account.openInvoices === 1 ? "invoice" : "invoices"}
            </p>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Overdue</CardDescription>
            <CardTitle className={`text-2xl tabular-nums ${dec(account.overdueAmount).gt(0) ? "text-destructive" : ""}`}>{money(account.overdueAmount)}</CardTitle>
            <p className="text-xs text-muted-foreground">
              {account.overdueInvoices > 0
                ? `${account.overdueInvoices} past due · oldest due ${formatDateOnly(account.oldestOverdue!)}`
                : "Nothing past its due date"}
            </p>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Credit available</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{account.available === null ? "No credit" : money(account.available)}</CardTitle>
            <p className="text-xs text-muted-foreground">
              {account.creditLimit === null ? "Sales must be paid in full" : `Limit ${formatAmount(account.creditLimit)} · ${account.creditDays} days to pay`}
              {account.onHold && <span className="block font-medium text-destructive">On hold: overdue invoices</span>}
            </p>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Bought (after returns)</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{money(account.soldTotal)}</CardTitle>
            <p className="text-xs text-muted-foreground">{account.salesCount} completed sales</p>
          </CardHeader>
        </Card>
      </div>

      <Tabs defaultValue={tab}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="account">Statement</TabsTrigger>
          <TabsTrigger value="invoices">Unpaid invoices ({open.invoices.length})</TabsTrigger>
          {sales && <TabsTrigger value="sales">Sales ({sales.total})</TabsTrigger>}
          <TabsTrigger value="payments">Payments ({payments.total})</TabsTrigger>
        </TabsList>

        <TabsContent value="details">
          <Card>
            <CardContent>
              <DetailList
                items={[
                  { label: "Code", value: <span className="font-mono">{customer.code}</span> },
                  { label: "Status", value: <ActiveBadge active={customer.isActive} /> },
                  { label: "Phone", value: customer.phone && <a href={`tel:${customer.phone}`} className="underline">{customer.phone}</a> },
                  { label: "Email", value: customer.email && <a href={`mailto:${customer.email}`} className="underline">{customer.email}</a> },
                  { label: "Credit limit", value: customer.creditLimit ? money(customer.creditLimit) : "No credit allowed" },
                  {
                    label: "Credit days",
                    value: customer.creditDays != null ? `${customer.creditDays} days` : `Shop default (${settings.sales.defaultCreditDays} days)`,
                  },
                  { label: "Address", value: customer.address && <span className="whitespace-pre-line">{customer.address}</span> },
                  { label: "Notes", value: customer.notes && <span className="whitespace-pre-line">{customer.notes}</span> },
                  {
                    label: "Added",
                    value: `${formatDateTime(customer.createdAt, tz)}${customer.createdBy ? ` by ${customer.createdBy.fullName}` : ""}`,
                  },
                ]}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="account" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Opening balance</CardTitle>
              <CardDescription>What this customer owed before the shop started using the system.</CardDescription>
            </CardHeader>
            <CardContent>
              {opening ? (
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                  <span>
                    <span className="font-medium tabular-nums">{money(opening.amount)}</span> as of {formatDateOnly(opening.asOfDate)}, due{" "}
                    {formatDateOnly(opening.dueDate)}
                    {dec(opening.paidAmount).gt(0) && <span className="text-muted-foreground"> · {formatAmount(opening.paidAmount)} paid</span>}
                    <span className="text-muted-foreground"> · entered by {opening.createdBy.fullName}</span>
                    {opening.notes && <span className="block text-muted-foreground">{opening.notes}</span>}
                  </span>
                  {canAdjust && dec(opening.paidAmount).isZero() && (
                    <VoidButton
                      size="sm"
                      url={`/api/customers/opening-balances/${opening.id}/void`}
                      label="Void"
                      title="Void the opening balance?"
                      description="Use this if the amount was wrong. It stays on the statement as voided, and you can enter the right amount afterwards."
                      done="Opening balance voided."
                    />
                  )}
                </div>
              ) : canAdjust ? (
                <CustomerOpeningBalanceButton customerId={customer.id} customerName={customer.name} today={today} creditDays={account.creditDays} />
              ) : (
                <p className="text-sm text-muted-foreground">None entered.</p>
              )}
            </CardContent>
          </Card>

          <Form action={`/customers/${customer.id}`} scroll={false} className="flex flex-wrap items-end gap-2" aria-label="Statement period">
            <input type="hidden" name="tab" value="account" />
            <div className="grid gap-1 text-sm">
              <span>From</span>
              <DatePickerInput name="from" aria-label="Statement from" className="w-40" today={today} defaultValue={statement.from} max={today} />
            </div>
            <div className="grid gap-1 text-sm">
              <span>To</span>
              <DatePickerInput name="to" aria-label="Statement to" className="w-40" today={today} defaultValue={statement.to} max={today} />
            </div>
            <PendingSubmitButton variant="outline">Show</PendingSubmitButton>
          </Form>
          {statement.entries.length === 0 && dec(statement.openingBalance).isZero() ? (
            <EmptyState title="Nothing in this period" description="Sales to this customer, payments and returns appear here with the running balance." />
          ) : (
            <>
              <CustomerStatementTable statement={statement} timeZone={tz} />
              {statement.truncated && <p className="text-sm text-muted-foreground">Only the first entries of this period are shown. Choose a shorter period to see the rest.</p>}
            </>
          )}
        </TabsContent>

        <TabsContent value="invoices" className="space-y-3">
          {open.invoices.length === 0 ? (
            <EmptyState title="Nothing unpaid" description="Credit sales that still have something to pay appear here." />
          ) : (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Invoice</TableHead>
                    <TableHead className="hidden sm:table-cell">Date</TableHead>
                    <TableHead>Due</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Total</TableHead>
                    <TableHead className="text-right">Still owed</TableHead>
                    {canReceive && (
                      <TableHead className="w-24">
                        <span className="sr-only">Receive</span>
                      </TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {open.invoices.map((d) => {
                    const overdue = d.dueDate !== null && d.dueDate < today;
                    return (
                      <TableRow key={`${d.kind}:${d.id}`}>
                        <TableCell>
                          {d.kind === "sale" ? (
                            <Link href={`/sales/${d.id}`} className="font-mono font-medium hover:underline">
                              {d.number}
                            </Link>
                          ) : (
                            d.number
                          )}
                        </TableCell>
                        <TableCell className="hidden text-sm sm:table-cell">{formatDateOnly(d.date)}</TableCell>
                        <TableCell className={`text-sm ${overdue ? "font-medium text-destructive" : ""}`}>
                          {d.dueDate ? formatDateOnly(d.dueDate) : "—"}
                          {overdue && (
                            <Badge variant="destructive" className="ml-2">
                              Overdue
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatAmount(d.total)}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{formatAmount(d.amountDue)}</TableCell>
                        {canReceive && (
                          <TableCell>
                            <Link
                              href={`/sales/payments/new?customerId=${customer.id}${d.kind === "sale" ? `&saleId=${d.id}` : ""}`}
                              className="text-sm font-medium underline"
                            >
                              Receive
                            </Link>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        {sales && (
          <TabsContent value="sales" className="space-y-3">
            {sales.rows.length === 0 ? (
              <EmptyState title="No sales to this customer yet" />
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
                          <div className="flex flex-wrap gap-1">
                            <SaleStatusBadge status={s.status} />
                            {s.status === "COMPLETED" && s.paymentStatus !== "PAID" && <PaymentStatusBadge status={s.paymentStatus} overdue={s.overdue} />}
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatAmount(s.grandTotal)}
                          {!s.returnedAmount.isZero() && <div className="text-xs text-muted-foreground">−{formatAmount(s.returnedAmount)} returned</div>}
                          {Number(s.amountDue) > 0 && <div className="text-xs text-muted-foreground">{formatAmount(s.amountDue)} owed</div>}
                        </TableCell>
                        <TableCell className="hidden text-sm whitespace-nowrap sm:table-cell">{formatDateTime(s.soldAt, tz)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            {sales.total > sales.rows.length && (
              <Link href={`/sales?customerId=${customer.id}`} className="text-sm underline">
                See all {sales.total} sales
              </Link>
            )}
          </TabsContent>
        )}

        <TabsContent value="payments" className="space-y-3">
          {payments.rows.length === 0 ? (
            <EmptyState title="No payments yet" description="Money this customer pays against what they owe appears here." />
          ) : (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Receipt</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="hidden sm:table-cell">Paid by</TableHead>
                    <TableHead>Date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.rows.map((p) => (
                    <TableRow key={p.id} className="relative">
                      <TableCell>
                        <Link href={`/sales/payments/${p.id}`} className="font-mono font-medium after:absolute after:inset-0 hover:underline">
                          {p.receiptNumber}
                        </Link>
                        {p.status === "VOIDED" && (
                          <Badge variant="outline" className="ml-2">
                            Voided
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className={`text-right tabular-nums ${p.status === "VOIDED" ? "text-muted-foreground line-through" : ""}`}>{formatAmount(p.amount)}</TableCell>
                      <TableCell className="hidden sm:table-cell">
                        {p.paymentMethod.name}
                        {p.reference && <span className="text-muted-foreground"> · {p.reference}</span>}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">{formatDateOnly(p.receivedOn)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {payments.total > payments.rows.length && (
            <Link href={`/sales/payments?customerId=${customer.id}`} className="text-sm underline">
              See all {payments.total} payments
            </Link>
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}
