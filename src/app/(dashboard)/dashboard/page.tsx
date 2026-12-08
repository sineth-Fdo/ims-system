import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { SettingsIcon, UsersIcon, ShieldCheckIcon, ChartColumnIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ColumnChart } from "@/components/reports/column-chart";
import { RankedBars } from "@/components/reports/ranked-bars";
import { PageHeader } from "@/components/shared/page-header";
import { SalesInsightsSkeleton, StatCardsSkeleton } from "@/components/shared/skeletons";
import { requirePageUser } from "@/lib/auth/session";
import { can, type PermissionKey } from "@/lib/permissions";
import { getSetting } from "@/services/settings.service";
import { getStockSummary } from "@/services/inventory.service";
import { getPayablesSummary } from "@/services/supplier-account.service";
import { getSalesToday } from "@/services/sale.service";
import { getReceivablesSummary } from "@/services/customer-account.service";
import { localDateString } from "@/lib/dates";
import { formatAmount, formatMoney } from "@/lib/money";
import { getSalesInsights, type SalesInsights } from "@/services/dashboard.service";

export const metadata: Metadata = { title: "Dashboard" };

const SETUP_LINKS: { href: string; title: string; description: string; icon: typeof UsersIcon; permission: PermissionKey }[] = [
  { href: "/settings", title: "Shop settings", description: "Shop name, contact details, invoice numbering, discount limits and payment methods.", icon: SettingsIcon, permission: "settings.view" },
  { href: "/users", title: "Staff accounts", description: "Create logins for cashiers, managers and stock staff.", icon: UsersIcon, permission: "users.view" },
  { href: "/users/roles", title: "Roles & permissions", description: "Review what each role is allowed to do.", icon: ShieldCheckIcon, permission: "users.view" },
];

export default async function DashboardPage() {
  // The settings query runs alongside the session read: wait for a real request so `next build`
  // (which prerenders pages) never queries the database.
  await connection();
  const [user, shop] = await Promise.all([requirePageUser(), getSetting("shop.profile")]);
  const links = SETUP_LINKS.filter((l) => can(user, l.permission));
  const canReport = can(user, "reports.operational") || can(user, "reports.financial");
  const cardCount = ["sales.view", "customers.view", "inventory.view", "purchases.view"].filter((p) => can(user, p as PermissionKey)).length * 2;

  // The header and links show at once; the figures stream in behind skeletons of their own shape,
  // so a slow query delays only its own section.
  return (
    <>
      <PageHeader title={`Welcome, ${user.fullName.split(" ")[0]}`} description={`${shop.name} · signed in as ${user.roleName}`} />
      {cardCount > 0 && (
        <Suspense fallback={<StatCardsSkeleton count={Math.min(cardCount, 9)} />}>
          <DashboardCards user={user} />
        </Suspense>
      )}
      {can(user, "reports.operational") && can(user, "sales.view") && (
        <Suspense fallback={<SalesInsightsSkeleton />}>
          <SalesInsightsSection user={user} />
        </Suspense>
      )}
      {canReport && (
        <Link href="/reports" className="mb-6 block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          <Card className="transition-colors hover:bg-muted/50">
            <CardHeader className="flex flex-row items-center gap-3">
              <ChartColumnIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              <div>
                <CardTitle className="text-base">Reports</CardTitle>
                <CardDescription>Sales, purchases, stock and financial reports for any period, with Excel export and print.</CardDescription>
              </div>
            </CardHeader>
          </Card>
        </Link>
      )}
      {links.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
              <Card className="h-full transition-colors hover:bg-muted/50">
                <CardHeader>
                  <l.icon className="mb-2 size-5 text-muted-foreground" aria-hidden />
                  <CardTitle className="text-base">{l.title}</CardTitle>
                  <CardDescription>{l.description}</CardDescription>
                </CardHeader>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

type PageUser = Awaited<ReturnType<typeof requirePageUser>>;

async function SalesInsightsSection({ user }: { user: PageUser }) {
  const insights = await getSalesInsights(user);
  return insights ? <SalesInsightsPanel insights={insights} /> : null;
}

/** Today's sales, what customers owe, stock alerts and what is owed to suppliers. */
async function DashboardCards({ user }: { user: PageUser }) {
  const [stock, payables, sales, receivables, localization] = await Promise.all([
    can(user, "inventory.view") ? getStockSummary(user) : null,
    can(user, "purchases.view") ? getPayablesSummary(user) : null,
    can(user, "sales.view") ? getSalesToday(user) : null,
    can(user, "customers.view") ? getReceivablesSummary(user) : null,
    getSetting("localization"),
  ]);
  const today = localDateString(new Date(), localization.timezone);
  const salesCards = sales
    ? [
        {
          label: "Sales today",
          value: formatMoney(sales.net, localization.currency),
          href: `/sales?from=${today}&to=${today}`,
          hint: `${sales.count} ${sales.count === 1 ? "sale" : "sales"}${sales.returns ? ` · ${formatMoney(sales.returned, localization.currency)} returned` : ""}`,
          alert: false,
        },
        ...(sales.grossProfit !== null
          ? [
              {
                label: "Gross profit today",
                value: formatMoney(sales.grossProfit, localization.currency),
                href: `/sales?from=${today}&to=${today}`,
                hint: "Sales without tax, less the cost of the goods sold, after returns",
                alert: Number(sales.grossProfit) < 0,
              },
            ]
          : []),
      ]
    : [];
  const stockCards = stock
    ? [
        { label: "Out of stock", value: String(stock.outOfStock), href: "/inventory?stock=out", hint: "Active products with none on the shop floor" },
        { label: "Low stock", value: String(stock.lowStock), href: "/inventory?stock=low", hint: "At or below the reorder level" },
        ...(stock.sellableValue !== null
          ? [{ label: "Stock value", value: formatMoney(stock.sellableValue, localization.currency), href: "/inventory?sort=value_desc", hint: "Shop floor, at average cost" }]
          : []),
      ]
    : [];
  const payableCards = payables
    ? [
        {
          label: "Owed to suppliers",
          value: formatMoney(payables.owed, localization.currency),
          href: "/purchases/payables",
          hint: `${payables.suppliers} suppliers · ${payables.drafts} purchases not yet received`,
          alert: false,
        },
        {
          label: "Overdue to suppliers",
          value: formatMoney(payables.overdue, localization.currency),
          href: "/purchases/payables?overdue=1",
          hint: `${payables.overdueSuppliers} suppliers past a due date`,
          alert: Number(payables.overdue) > 0,
        },
      ]
    : [];
  const receivableCards = receivables
    ? [
        {
          label: "Owed by customers",
          value: formatMoney(receivables.owed, localization.currency),
          href: "/sales/receivables",
          hint: `${receivables.customers} ${receivables.customers === 1 ? "customer" : "customers"} with unpaid credit sales`,
          alert: false,
        },
        {
          label: "Overdue from customers",
          value: formatMoney(receivables.overdue, localization.currency),
          href: "/sales/receivables?overdue=1",
          hint: `${receivables.overdueCustomers} ${receivables.overdueCustomers === 1 ? "customer" : "customers"} past a due date`,
          alert: Number(receivables.overdue) > 0,
        },
      ]
    : [];
  const cards = [...salesCards, ...receivableCards, ...stockCards.map((c) => ({ ...c, alert: false })), ...payableCards];

  if (!cards.length) return null;
  return (
    <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((c) => (
        <Link key={c.label} href={c.href} className="rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          <Card className="h-full transition-colors hover:bg-muted/50">
            <CardHeader>
              <CardDescription>{c.label}</CardDescription>
              <CardTitle className={`text-2xl tabular-nums ${c.alert ? "text-destructive" : ""}`}>{c.value}</CardTitle>
              <p className="text-xs text-muted-foreground">{c.hint}</p>
            </CardHeader>
          </Card>
        </Link>
      ))}
    </div>
  );
}

function SalesInsightsPanel({ insights }: { insights: SalesInsights }) {
  const { month, trend, topProducts, takingsToday, currency, today } = insights;
  const change = month.change === null ? null : Number(month.change);
  return (
    <section aria-labelledby="sales-insights" className="mb-6 space-y-4">
      <h2 id="sales-insights" className="sr-only">
        Sales insights
      </h2>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardDescription>Net sales · last 30 days</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{formatMoney(trend.total, currency)}</CardTitle>
          </CardHeader>
          <CardContent>
            <ColumnChart title="Net sales per day, last 30 days" measure="Net sales" type="money" points={trend.points} currency={currency} />
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted-foreground">Show as a table</summary>
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="py-1 font-medium">Day</th>
                    <th className="py-1 text-right font-medium">Net sales ({currency})</th>
                  </tr>
                </thead>
                <tbody>
                  {trend.points.map((p) => (
                    <tr key={p.key} className="border-t">
                      <td className="py-1">
                        <Link href={`/sales?from=${p.key}&to=${p.key}`} className="hover:underline">
                          {p.label}
                        </Link>
                      </td>
                      <td className="py-1 text-right tabular-nums">{formatAmount(p.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </CardContent>
        </Card>
        <div className="grid gap-4">
          <Link href={`/reports/sales?from=${month.from}&to=${today}`} className="rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <Card className="h-full transition-colors hover:bg-muted/50">
              <CardHeader>
                <CardDescription>Net sales this month</CardDescription>
                <CardTitle className="text-2xl tabular-nums">{formatMoney(month.netSales, currency)}</CardTitle>
                <p className="text-xs text-muted-foreground">
                  {change === null ? (
                    "No sales in the same days of last month to compare with"
                  ) : (
                    <>
                      <span className={change < 0 ? "font-medium text-destructive" : "font-medium"}>
                        {change > 0 ? "▲" : change < 0 ? "▼" : ""} {Math.abs(change).toFixed(1)}%
                      </span>{" "}
                      vs the same days of last month · {month.sales} {month.sales === 1 ? "sale" : "sales"}
                    </>
                  )}
                </p>
              </CardHeader>
            </Card>
          </Link>
          {month.grossProfit !== null && (
            <Link href={`/reports/financial?view=profit&from=${month.from}&to=${today}`} className="rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
              <Card className="h-full transition-colors hover:bg-muted/50">
                <CardHeader>
                  <CardDescription>Gross profit this month</CardDescription>
                  <CardTitle className={`text-2xl tabular-nums ${Number(month.grossProfit) < 0 ? "text-destructive" : ""}`}>{formatMoney(month.grossProfit, currency)}</CardTitle>
                  <p className="text-xs text-muted-foreground">{month.margin === null ? "No revenue yet this month" : `${month.margin}% margin on sales without tax`}</p>
                </CardHeader>
              </Card>
            </Link>
          )}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top products this month</CardTitle>
            <CardDescription>By net sales, after returns</CardDescription>
          </CardHeader>
          <CardContent>
            {topProducts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No sales yet this month.</p>
            ) : (
              <RankedBars
                label="Top products this month by net sales"
                currency={currency}
                items={topProducts.map((p) => ({ id: p.id, name: p.name, detail: p.sku, value: p.net, href: `/products/${p.id}` }))}
              />
            )}
            <Link href={`/reports/sales?view=products&from=${month.from}&to=${today}`} className="mt-4 inline-block text-sm text-muted-foreground hover:underline">
              All products →
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Money taken today</CardTitle>
            <CardDescription>By payment method: sales and customer payments, less refunds</CardDescription>
          </CardHeader>
          <CardContent>
            {takingsToday.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing taken yet today.</p>
            ) : (
              <dl className="divide-y text-sm">
                {takingsToday.map((t) => (
                  <div key={t.name} className="flex justify-between gap-3 py-2">
                    <dt>{t.name}</dt>
                    <dd className={`tabular-nums ${Number(t.net) < 0 ? "text-destructive" : ""}`}>{formatMoney(t.net, currency)}</dd>
                  </div>
                ))}
              </dl>
            )}
            <Link href={`/reports/sales?view=payments&from=${today}&to=${today}`} className="mt-4 inline-block text-sm text-muted-foreground hover:underline">
              Payment report →
            </Link>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
