"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { roleDetailsSchema } from "@/lib/validations/users";

export type RoleTemplate = { id: string; name: string; permissions: string[] };

const NO_TEMPLATE = "none";
const createFormSchema = roleDetailsSchema.extend({ template: z.string() });

/**
 * New role: a name, what it is for, and the permissions to start from. Copying an existing role
 * ("like Cashier, plus reports") is the common case; the permissions are fine-tuned afterwards.
 */
export function CreateRoleDialog({
  open,
  onOpenChange,
  templates,
  initialTemplate,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: RoleTemplate[];
  initialTemplate?: string;
  onCreated: (role: { id: string; name: string }) => void;
}) {
  const { form, submit } = useApiForm(createFormSchema, { name: "", description: "", template: NO_TEMPLATE });

  useEffect(() => {
    if (!open) return;
    const template = templates.find((t) => t.id === initialTemplate);
    form.reset({ name: template ? `${template.name} (copy)` : "", description: "", template: template?.id ?? NO_TEMPLATE });
  }, [open, form, initialTemplate, templates]);

  const onSubmit = submit(async ({ template, ...details }) => {
    const permissions = templates.find((t) => t.id === template)?.permissions ?? [];
    const role = await api<{ id: string; name: string }>("/api/roles", { method: "POST", body: { ...details, permissions } });
    toast.success(`Role "${role.name}" created. Adjust its permissions, then give it to users.`);
    onOpenChange(false);
    onCreated(role);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New role</DialogTitle>
          <DialogDescription>A role is a set of permissions you give to users, e.g. &ldquo;Senior cashier&rdquo; or &ldquo;Accountant&rdquo;.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <TextField control={form.control} name="name" label="Role name" autoFocus />
            <TextareaField control={form.control} name="description" label="What is it for? (optional)" rows={2} />
            <SelectField
              control={form.control}
              name="template"
              label="Start with the permissions of"
              description="You can change every permission after creating the role."
              options={[
                { value: NO_TEMPLATE, label: "Nothing (no permissions)" },
                ...templates.map((t) => ({ value: t.id, label: `${t.name} (${t.permissions.length} permissions)` })),
              ]}
            />
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />}
              Create role
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Rename a custom role or change its description. Users keep the role; only the label changes. */
export function EditRoleDialog({
  role,
  open,
  onOpenChange,
  onSaved,
}: {
  role: { id: string; name: string; description: string | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { form, submit } = useApiForm(roleDetailsSchema, { name: role.name, description: role.description ?? "" });

  useEffect(() => {
    if (open) form.reset({ name: role.name, description: role.description ?? "" });
  }, [open, form, role]);

  const onSubmit = submit(async (values) => {
    await api(`/api/roles/${role.id}`, { method: "PATCH", body: values });
    toast.success("Role updated.");
    onOpenChange(false);
    onSaved();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename role</DialogTitle>
          <DialogDescription>Users with this role keep it; only its name and description change.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <TextField control={form.control} name="name" label="Role name" autoFocus />
            <TextareaField control={form.control} name="description" label="What is it for? (optional)" rows={2} />
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
