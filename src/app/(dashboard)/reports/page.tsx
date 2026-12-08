import type { Metadata } from "next";
import Link from "next/link";
import { ChartColumnIcon, LandmarkIcon, PackageSearchIcon, ShoppingCartIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { REPORT_GROUPS, visibleViews, type ReportGroupKey } from "@/lib/reports/catalog";

export const metadata: Metadata = { title: "Reports" };

const ICONS: Record<ReportGroupKey, typeof ChartColumnIcon> = {
  sales: ChartColumnIcon,
  purchases: ShoppingCartIcon,
  stock: PackageSearchIcon,
  financial: LandmarkIcon,
};

/** Every report the user may open, by area. */
export default async function ReportsPage() {
  const user = await requirePageUser();
  const groups = REPORT_GROUPS.map((g) => ({ group: g, views: visibleViews(user, g) })).filter((g) => g.views.length);
  if (!groups.length) return <AccessDenied message="Reports need the operational or financial reports permission." />;
  return (
    <>
      <PageHeader
        title="Reports"
        description="Every figure is worked out from the records when you open a report: nothing is typed in or kept aside. Print any report, or export it to Excel."
      />
      <div className="grid gap-4 md:grid-cols-2">
        {groups.map(({ group, views }) => {
          const Icon = ICONS[group.key];
          return (
            <Card key={group.key}>
              <CardHeader>
                <Icon className="mb-1 size-5 text-muted-foreground" aria-hidden />
                <CardTitle>
                  <Link href={`/reports/${group.key}`} className="hover:underline">
                    {group.title}
                  </Link>
                </CardTitle>
                <CardDescription>{group.description}</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="divide-y rounded-lg border">
                  {views.map((v) => (
                    <li key={v.key}>
                      <Link href={`/reports/${group.key}?view=${v.key}`} className="block px-3 py-2 text-sm hover:bg-muted/50">
                        <span className="font-medium">{v.heading}</span>
                        <span className="block text-xs text-muted-foreground">{v.description}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          );
        })}
      </div>
      {!can(user, "reports.financial") && (
        <p className="mt-6 text-sm text-muted-foreground">Cost, profit and stock value figures are shown to users with the financial reports permission.</p>
      )}
    </>
  );
}
