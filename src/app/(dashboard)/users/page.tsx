import type { Metadata } from "next";
import { UsersIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { AddUserButton, UserRowActions } from "@/components/users/user-actions";
import { requirePageUser } from "@/lib/auth/session";
import { can, OWNER_ROLE_KEY } from "@/lib/permissions";
import { formatDateTime } from "@/lib/dates";
import { userListQuery } from "@/lib/validations/users";
import { listUsers } from "@/services/user.service";
import { listRoles } from "@/services/role.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage({ searchParams }: PageProps<"/users">) {
  const user = await requirePageUser();
  if (!can(user, "users.view")) return <AccessDenied />;

  const params = await searchParams;
  const parsed = userListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : userListQuery.parse({});
  const [result, roles, localization] = await Promise.all([listUsers(user, query), listRoles(user), getSetting("localization")]);
  keepPageInRange("/users", params, result);
  const roleOptions = roles.map((r) => ({ id: r.id, key: r.key, name: r.name }));
  // Roles this user may give to others: owners any; others only roles within their own rights.
  const isOwner = user.roleKey === OWNER_ROLE_KEY;
  const assignableRoles = roles
    .filter((r) => isOwner || (r.key !== OWNER_ROLE_KEY && r.permissions.every((p) => user.permissions.has(p))))
    .map((r) => ({ id: r.id, key: r.key, name: r.name }));
  const canManage = can(user, "users.manage");

  return (
    <>
      <PageHeader
        title="Users"
        description="Staff accounts and what role each person has."
        actions={canManage ? <AddUserButton roles={assignableRoles} /> : undefined}
      />
      <Toolbar>
        <SearchInput placeholder="Search name or email…" />
        <FilterSelect param="roleId" label="Role" allLabel="All roles" options={roleOptions.map((r) => ({ value: r.id, label: r.name }))} />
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
        <EmptyState icon={UsersIcon} title="No users found" description="Try a different search or filter." />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead className="hidden md:table-cell">Phone</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden lg:table-cell">Last sign-in</TableHead>
                {canManage && <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((row) => (
                <TableRow key={row.id} className={row.isActive ? undefined : "text-muted-foreground"}>
                  <TableCell>
                    <div className="font-medium">
                      {row.fullName}
                      {row.id === user.id && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}
                    </div>
                    <div className="text-xs text-muted-foreground">{row.email}</div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{row.phone ?? "—"}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{row.role.name}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={row.isActive ? "outline" : "destructive"}>{row.isActive ? "Active" : "Inactive"}</Badge>
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {row.lastLoginAt ? formatDateTime(row.lastLoginAt, localization.timezone) : "Never"}
                  </TableCell>
                  {canManage && (
                    <TableCell>
                      <UserRowActions
                        user={row}
                        // The user's current role stays in the list so the form can show it.
                        roles={assignableRoles.some((r) => r.id === row.role.id) ? assignableRoles : [...assignableRoles, row.role]}
                        isSelf={row.id === user.id}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TablePagination basePath="/users" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
    </>
  );
}
