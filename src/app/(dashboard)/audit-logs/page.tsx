import type { Metadata } from "next";
import { ScrollTextIcon, TriangleAlertIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { FilterSelect, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { formatDateTime } from "@/lib/dates";
import { paginationQuery } from "@/lib/validations/common";
import { listAuditLogs } from "@/services/audit.service";
import { isAuditLogEnabled } from "@/lib/audit-flag";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Audit log" };

const ENTITY_TYPES = [
  "Auth",
  "UserProfile",
  "Role",
  "SystemSetting",
  "PaymentMethod",
  "Product",
  "Category",
  "Brand",
  "VehicleMake",
  "VehicleModel",
  "VehicleEngine",
  "Vehicle",
  "Supplier",
  "Customer",
];

function ChangesCell({ changes }: { changes: unknown }) {
  if (!changes || (typeof changes === "object" && Object.keys(changes).length === 0)) return <span className="text-muted-foreground">—</span>;
  return (
    <pre className="max-w-md overflow-x-auto rounded bg-muted px-2 py-1 font-mono text-xs whitespace-pre-wrap">
      {JSON.stringify(changes, null, 1)}
    </pre>
  );
}

export default async function AuditLogPage({ searchParams }: PageProps<"/audit-logs">) {
  const user = await requirePageUser();
  if (!can(user, "audit.view")) return <AccessDenied />;

  const params = await searchParams;
  const parsed = paginationQuery.safeParse(params);
  const { page, pageSize } = parsed.success ? parsed.data : paginationQuery.parse({});
  const entityType = typeof params.entityType === "string" && ENTITY_TYPES.includes(params.entityType) ? params.entityType : undefined;

  const [{ rows, total }, localization] = await Promise.all([
    listAuditLogs(user, { page, pageSize, entityType }),
    getSetting("localization"),
  ]);
  keepPageInRange("/audit-logs", params, { page, pageSize, total });

  return (
    <>
      <PageHeader title="Audit log" description="A permanent record of important actions. Entries cannot be edited or deleted." />
      {!isAuditLogEnabled() && (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">Audit logging is switched off.</span> New actions are not being recorded
            (AUDIT_LOG_ENABLED=false). This is meant for development only. Turn it back on before going live.
          </p>
        </div>
      )}
      <Toolbar>
        <FilterSelect param="entityType" label="Record type" allLabel="All records" options={ENTITY_TYPES.map((t) => ({ value: t, label: t }))} />
      </Toolbar>
      {rows.length === 0 ? (
        <EmptyState icon={ScrollTextIcon} title="No entries" />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Action</TableHead>
                <TableHead className="hidden md:table-cell">Record</TableHead>
                <TableHead className="hidden lg:table-cell">Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id.toString()}>
                  <TableCell className="whitespace-nowrap">{formatDateTime(row.createdAt, localization.timezone)}</TableCell>
                  <TableCell>{row.user?.fullName ?? <span className="text-muted-foreground">System / anonymous</span>}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-mono">{row.action}</Badge>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <div>{row.entityType}</div>
                    {row.entityId && <div className="font-mono text-xs text-muted-foreground">{row.entityId}</div>}
                  </TableCell>
                  <TableCell className="hidden align-top lg:table-cell">
                    <ChangesCell changes={row.changes} />
                    {row.ipAddress && <div className="mt-1 text-xs text-muted-foreground">IP {row.ipAddress}</div>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/audit-logs" params={params} page={page} pageSize={pageSize} total={total} />
    </>
  );
}
