import type { Metadata } from "next";
import Link from "next/link";
import { SettingsIcon, UsersIcon, ShieldCheckIcon } from "lucide-react";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";
import { requirePageUser } from "@/lib/auth/session";
import { can, type PermissionKey } from "@/lib/permissions";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Dashboard" };

const SETUP_LINKS: { href: string; title: string; description: string; icon: typeof UsersIcon; permission: PermissionKey }[] = [
  { href: "/settings", title: "Shop settings", description: "Shop name, contact details, invoice numbering, discount limits and payment methods.", icon: SettingsIcon, permission: "settings.view" },
  { href: "/users", title: "Staff accounts", description: "Create logins for cashiers, managers and stock staff.", icon: UsersIcon, permission: "users.view" },
  { href: "/users/roles", title: "Roles & permissions", description: "Review what each role is allowed to do.", icon: ShieldCheckIcon, permission: "users.view" },
];

export default async function DashboardPage() {
  const [user, shop] = await Promise.all([requirePageUser(), getSetting("shop.profile")]);
  const links = SETUP_LINKS.filter((l) => can(user, l.permission));

  return (
    <>
      <PageHeader title={`Welcome, ${user.fullName.split(" ")[0]}`} description={`${shop.name} · signed in as ${user.roleName}`} />
      <p className="mb-4 text-sm text-muted-foreground">
        Sales, stock and credit figures will appear here as those modules are added.
      </p>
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
