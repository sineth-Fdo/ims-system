"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, errorMessage } from "@/lib/api/client";
import { PERMISSIONS, type PermissionKey } from "@/lib/permissions/keys";

export type RoleView = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  activeUsers: number;
  permissions: string[];
  editable: boolean;
  lockedReason?: string;
};

const MODULES = Object.entries(PERMISSIONS).reduce<Record<string, PermissionKey[]>>((acc, [key, def]) => {
  (acc[def.module] ??= []).push(key as PermissionKey);
  return acc;
}, {});

function RolePanel({ role }: { role: RoleView }) {
  const router = useRouter();
  const [selected, setSelected] = useState(() => new Set(role.permissions));
  const [saving, setSaving] = useState(false);
  const dirty = useMemo(
    () => selected.size !== role.permissions.length || role.permissions.some((p) => !selected.has(p)),
    [selected, role.permissions],
  );

  function toggle(key: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function save() {
    setSaving(true);
    try {
      await api(`/api/roles/${role.id}/permissions`, { method: "PUT", body: { permissions: [...selected] } });
      toast.success(`Permissions updated for ${role.name}.`);
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {role.name}
          <Badge variant="secondary">{role.activeUsers} active user{role.activeUsers === 1 ? "" : "s"}</Badge>
        </CardTitle>
        <CardDescription>{role.description}</CardDescription>
        {role.lockedReason && <p className="text-sm text-muted-foreground">{role.lockedReason}</p>}
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-6 md:grid-cols-2">
          {Object.entries(MODULES).map(([module, keys]) => (
            <fieldset key={module} className="space-y-2">
              <legend className="mb-1 text-sm font-semibold">{module}</legend>
              {keys.map((key) => {
                const id = `${role.id}-${key}`;
                return (
                  <div key={key} className="flex items-start gap-2">
                    <Checkbox
                      id={id}
                      checked={selected.has(key)}
                      disabled={!role.editable || saving}
                      onCheckedChange={(v) => toggle(key, v === true)}
                      className="mt-0.5"
                    />
                    <Label htmlFor={id} className="leading-snug font-normal">
                      {PERMISSIONS[key].description}
                    </Label>
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
        {role.editable && (
          <div className="flex gap-2">
            <Button onClick={save} disabled={!dirty || saving}>
              {saving && <Spinner />}
              Save permissions
            </Button>
            <Button variant="outline" onClick={() => setSelected(new Set(role.permissions))} disabled={!dirty || saving}>
              Discard changes
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function RolePermissionsEditor({ roles }: { roles: RoleView[] }) {
  return (
    <Tabs defaultValue={roles[0]?.id}>
      <TabsList className="flex-wrap">
        {roles.map((r) => (
          <TabsTrigger key={r.id} value={r.id}>
            {r.name}
          </TabsTrigger>
        ))}
      </TabsList>
      {roles.map((r) => (
        <TabsContent key={r.id} value={r.id}>
          {/* key resets local state when the server data changes after saving */}
          <RolePanel key={r.permissions.join(",")} role={r} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
