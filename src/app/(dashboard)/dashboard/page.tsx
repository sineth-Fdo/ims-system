import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { SettingsIcon, UsersIcon, ShieldCheckIcon } from "lucide-react";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";
import { requirePageUser } from "@/lib/auth/session";
import { can, type PermissionKey } from "@/lib/permissions";
import { getSetting } from "@/services/settings.service";
import { getStockSummary } from "@/services/inventory.service";
import { getPayablesSummary } from "@/services/supplier-account.service";
import { getSalesToday } from "@/services/sale.service";
import { getReceivablesSummary } from "@/services/customer-account.service";
import { localDateString } from "@/lib/dates";
import { formatMoney } from "@/lib/money";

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

  return (
    <>
      <PageHeader title={`Welcome, ${user.fullName.split(" ")[0]}`} description={`${shop.name} · signed in as ${user.roleName}`} />
      {cards.length > 0 && (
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
