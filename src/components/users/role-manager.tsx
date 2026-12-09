"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CopyIcon, LockIcon, PencilIcon, PlusIcon, ShieldCheckIcon, Trash2Icon, TriangleAlertIcon, UsersIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import {
  ALL_PERMISSION_KEYS,
  PERMISSIONS,
  dependentsOf,
  missingRequirements,
  requirementsOf,
  type PermissionKey,
} from "@/lib/permissions/keys";
import { CreateRoleDialog, EditRoleDialog, type RoleTemplate } from "./role-dialogs";

export type RoleView = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  activeUsers: number;
  totalUsers: number;
  permissions: string[];
  /** Why the permissions can't be edited here (owner role, own role, no right), if so. */
  lockedReason?: string;
};

const MODULES = Object.entries(PERMISSIONS).reduce<Record<string, PermissionKey[]>>((acc, [key, def]) => {
  (acc[def.module] ??= []).push(key as PermissionKey);
  return acc;
}, {});

const describe = (keys: PermissionKey[]) => keys.map((k) => `"${PERMISSIONS[k].description}"`).join(", ");

/**
 * Users → Roles & permissions. The list on the left holds the built-in and custom roles; the panel
 * on the right shows one role's permissions. Ticking a permission also ticks what it needs
 * (e.g. voiding sales needs viewing them); unticking one also unticks what depends on it. The
 * server checks the same rules, and who may change what (see role.service.ts).
 */
export function RoleManager({
  roles,
  initialRoleId,
  canManage,
  actorPermissions,
  actorIsOwner,
}: {
  roles: RoleView[];
  initialRoleId?: string;
  canManage: boolean;
  actorPermissions: string[];
  actorIsOwner: boolean;
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState(() => (roles.some((r) => r.id === initialRoleId) ? initialRoleId! : roles[0]?.id));
  const [createOpen, setCreateOpen] = useState(false);
  const [templateId, setTemplateId] = useState<string | undefined>();
  const actorHas = useMemo(() => new Set(actorPermissions), [actorPermissions]);
  const selected = roles.find((r) => r.id === selectedId) ?? roles[0];

  // Non-owners can only copy roles whose permissions they have themselves (the server agrees).
  const templates: RoleTemplate[] = roles
    .filter((r) => actorIsOwner || r.permissions.every((p) => actorHas.has(p)))
    .map((r) => ({ id: r.id, name: r.name, permissions: r.permissions }));

  function select(id: string) {
    setSelectedId(id);
    // Keep the choice in the address (shareable, survives refresh) without a server round trip.
    const url = new URL(window.location.href);
    url.searchParams.set("role", id);
    window.history.replaceState(null, "", url);
  }

  function openCreate(fromId?: string) {
    setTemplateId(fromId);
    setCreateOpen(true);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
      <Card className="h-fit">
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-base">Roles</CardTitle>
          {canManage && (
            <Button size="sm" onClick={() => openCreate()}>
              <PlusIcon aria-hidden />
              New role
            </Button>
          )}
        </CardHeader>
        <CardContent className="px-2">
          <ul className="space-y-1" aria-label="Roles">
            {roles.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => select(r.id)}
                  aria-current={r.id === selected?.id ? "true" : undefined}
                  className={cn(
                    "w-full rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-muted",
                    r.id === selected?.id && "bg-muted font-medium",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate">{r.name}</span>
                    {r.isSystem ? (
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        Built-in
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="shrink-0 text-[10px]">
                        Custom
                      </Badge>
                    )}
                  </span>
                  <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                    {r.activeUsers} active user{r.activeUsers === 1 ? "" : "s"} · {r.permissions.length} of {ALL_PERMISSION_KEYS.length} permissions
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {selected && (
        <RolePanel
          // A new key resets local edits when another role is chosen or the server data changes.
          key={`${selected.id}:${selected.permissions.join(",")}`}
          role={selected}
          canManage={canManage}
          actorHas={actorHas}
          actorIsOwner={actorIsOwner}
          onDuplicate={() => openCreate(selected.id)}
          onDeleted={() => {
            const next = roles.find((r) => r.id !== selected.id);
            if (next) select(next.id);
            router.refresh();
          }}
        />
      )}

      <CreateRoleDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        templates={templates}
        initialTemplate={templateId}
        onCreated={(role) => {
          select(role.id);
          router.refresh();
        }}
      />
    </div>
  );
}

function RolePanel({
  role,
  canManage,
  actorHas,
  actorIsOwner,
  onDuplicate,
  onDeleted,
}: {
  role: RoleView;
  canManage: boolean;
  actorHas: Set<string>;
  actorIsOwner: boolean;
  onDuplicate: () => void;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState(() => new Set(role.permissions));
  const [saving, setSaving] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const editable = !role.lockedReason;
  const dirty = selected.size !== role.permissions.length || role.permissions.some((p) => !selected.has(p));
  const missing = useMemo(() => missingRequirements(selected), [selected]);

  /** Non-owners may only change permissions they have themselves. */
  const mayChange = (key: PermissionKey) => actorIsOwner || actorHas.has(key);

  function toggle(key: PermissionKey, on: boolean) {
    const next = new Set(selected);
    if (on) {
      const added = [key, ...requirementsOf(key)].filter((k) => !next.has(k));
      added.forEach((k) => next.add(k));
      const extra = added.filter((k) => k !== key);
      if (extra.length) toast.info(`Also ticked ${describe(extra)}, which this permission needs.`);
    } else {
      const removed = [key, ...dependentsOf(key)].filter((k) => next.has(k));
      removed.forEach((k) => next.delete(k));
      const extra = removed.filter((k) => k !== key);
      if (extra.length) toast.info(`Also unticked ${describe(extra)}, which can't work without it.`);
    }
    setSelected(next);
  }

  function toggleModule(keys: PermissionKey[], on: boolean) {
    const next = new Set(selected);
    for (const key of keys.filter(mayChange)) {
      if (on) [key, ...requirementsOf(key)].forEach((k) => next.add(k));
      else [key, ...dependentsOf(key)].forEach((k) => next.delete(k));
    }
    setSelected(next);
  }

  function addMissing() {
    const next = new Set(selected);
    missing.forEach((m) => m.missing.forEach((k) => next.add(k)));
    setSelected(next);
  }

  async function save() {
    setSaving(true);
    try {
      await api(`/api/roles/${role.id}/permissions`, { method: "PUT", body: { permissions: [...selected] } });
      toast.success(`Permissions saved for ${role.name}. They apply on each user's next page load.`);
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    try {
      await api(`/api/roles/${role.id}`, { method: "DELETE" });
      toast.success(`Role "${role.name}" deleted.`);
      setDeleteOpen(false);
      onDeleted();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  const inUse = role.totalUsers > 0;

  return (
    <Card>
      <CardHeader className="gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              <ShieldCheckIcon className="size-5 text-muted-foreground" aria-hidden />
              {role.name}
              <Badge variant={role.isSystem ? "outline" : "secondary"}>{role.isSystem ? "Built-in" : "Custom"}</Badge>
            </CardTitle>
            {role.description && <CardDescription>{role.description}</CardDescription>}
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <UsersIcon className="size-4" aria-hidden />
              {role.activeUsers} active user{role.activeUsers === 1 ? "" : "s"}
              {role.totalUsers > role.activeUsers && ` (+${role.totalUsers - role.activeUsers} deactivated)`}
              <span aria-hidden>·</span>
              {selected.size} of {ALL_PERMISSION_KEYS.length} permissions
            </p>
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onDuplicate}>
                <CopyIcon aria-hidden />
                Duplicate
              </Button>
              {!role.isSystem && (
                <>
                  <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
                    <PencilIcon aria-hidden />
                    Rename
                  </Button>
                  {/* A disabled button shows no tooltip, so the explanation sits on a wrapper. */}
                  <span title={inUse ? "Give its users another role first (Users page)." : undefined}>
                    <Button variant="outline" size="sm" className="text-destructive" disabled={inUse} onClick={() => setDeleteOpen(true)}>
                      <Trash2Icon aria-hidden />
                      Delete
                    </Button>
                  </span>
                </>
              )}
            </div>
          )}
        </div>
        {role.lockedReason && (
          <p className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            <LockIcon className="size-4 shrink-0" aria-hidden />
            {role.lockedReason}
          </p>
        )}
        {editable && !actorIsOwner && (
          <p className="text-sm text-muted-foreground">You can only change permissions that you have yourself; the others are greyed out.</p>
        )}
        {editable && missing.length > 0 && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <TriangleAlertIcon className="size-4 shrink-0" aria-hidden />
            <span className="flex-1">
              Some permissions need others to work:{" "}
              {missing.map((m) => `${PERMISSIONS[m.permission].description} needs ${describe(m.missing)}`).join("; ")}.
            </span>
            <Button size="sm" variant="outline" onClick={addMissing}>
              Add what&apos;s missing
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-6 md:grid-cols-2">
          {Object.entries(MODULES).map(([module, keys]) => {
            const ticked = keys.filter((k) => selected.has(k)).length;
            const moduleId = `${role.id}-module-${module}`;
            return (
              <fieldset key={module} className="space-y-2 rounded-lg border p-3">
                <legend className="sr-only">{module}</legend>
                <div className="flex items-center gap-2 border-b pb-2">
                  <Checkbox
                    id={moduleId}
                    checked={ticked === keys.length ? true : ticked === 0 ? false : "indeterminate"}
                    disabled={!editable || saving || !keys.some(mayChange)}
                    onCheckedChange={(v) => toggleModule(keys, v === true)}
                    aria-label={`All ${module} permissions`}
                  />
                  <Label htmlFor={moduleId} className="text-sm font-semibold">
                    {module}
                  </Label>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {ticked}/{keys.length}
                  </span>
                </div>
                {keys.map((key) => {
                  const id = `${role.id}-${key}`;
                  const needs = requirementsOf(key);
                  const allowed = mayChange(key);
                  return (
                    <div key={key} className="flex items-start gap-2" title={!allowed && editable ? "You don't have this permission yourself." : undefined}>
                      <Checkbox
                        id={id}
                        checked={selected.has(key)}
                        disabled={!editable || saving || !allowed}
                        onCheckedChange={(v) => toggle(key, v === true)}
                        className="mt-0.5"
                      />
                      <Label htmlFor={id} className="flex-col items-start gap-0.5 leading-snug font-normal">
                        <span>{PERMISSIONS[key].description}</span>
                        {needs.length > 0 && (
                          <span className="text-xs text-muted-foreground">Needs: {needs.map((k) => PERMISSIONS[k].description).join(", ")}</span>
                        )}
                      </Label>
                    </div>
                  );
                })}
              </fieldset>
            );
          })}
        </div>
        {editable && (
          <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-2 border-t bg-card/95 px-6 py-3 backdrop-blur">
            <Button onClick={save} disabled={!dirty || saving || missing.length > 0}>
              {saving && <Spinner />}
              Save permissions
            </Button>
            <Button variant="outline" onClick={() => setSelected(new Set(role.permissions))} disabled={!dirty || saving}>
              Discard changes
            </Button>
            {dirty && <span className="text-sm text-muted-foreground">Unsaved changes</span>}
          </div>
        )}
      </CardContent>

      {!role.isSystem && (
        <>
          <EditRoleDialog role={role} open={editOpen} onOpenChange={setEditOpen} onSaved={() => router.refresh()} />
          <ConfirmDialog
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
            title={`Delete the role "${role.name}"?`}
            description="Nobody has this role, so no one loses access. The audit log keeps a record of the role and its permissions."
            confirmLabel="Delete role"
            destructive
            onConfirm={remove}
          />
        </>
      )}
    </Card>
  );
}
