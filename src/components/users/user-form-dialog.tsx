"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { SelectField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { createUserSchema, updateUserSchema } from "@/lib/validations/users";

export type RoleOption = { id: string; key: string; name: string };
export type EditableUser = { id: string; fullName: string; email: string; phone: string | null; role: { id: string } };

export function CreateUserDialog({ open, onOpenChange, roles }: { open: boolean; onOpenChange: (o: boolean) => void; roles: RoleOption[] }) {
  const router = useRouter();
  const { form, submit } = useApiForm(createUserSchema, { fullName: "", email: "", phone: "", roleId: "", password: "" });

  useEffect(() => {
    if (open) form.reset();
  }, [open, form]);

  const onSubmit = submit(async (values) => {
    await api("/api/users", { method: "POST", body: values });
    toast.success(`Account created for ${values.fullName}.`);
    onOpenChange(false);
    router.refresh();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add user</DialogTitle>
          <DialogDescription>Give the user their email and password; they can change the password after signing in.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <TextField control={form.control} name="fullName" label="Full name" autoFocus />
            <TextField control={form.control} name="email" label="Email (used to sign in)" type="email" autoComplete="off" />
            <TextField control={form.control} name="phone" label="Phone (optional)" type="tel" />
            <SelectField control={form.control} name="roleId" label="Role" options={roles.map((r) => ({ value: r.id, label: r.name }))} />
            <TextField
              control={form.control}
              name="password"
              label="Initial password"
              type="password"
              autoComplete="new-password"
              description="At least 8 characters, with letters and numbers."
            />
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />}
              Create user
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EditUserDialog({
  user,
  open,
  onOpenChange,
  roles,
  isSelf,
}: {
  user: EditableUser;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  roles: RoleOption[];
  isSelf: boolean;
}) {
  const router = useRouter();
  const defaults = { fullName: user.fullName, email: user.email, phone: user.phone ?? "", roleId: user.role.id };
  const { form, submit } = useApiForm(updateUserSchema, defaults);

  useEffect(() => {
    if (open) form.reset({ fullName: user.fullName, email: user.email, phone: user.phone ?? "", roleId: user.role.id });
  }, [open, form, user]);

  const onSubmit = submit(async (values) => {
    await api(`/api/users/${user.id}`, { method: "PATCH", body: values });
    toast.success("User updated.");
    onOpenChange(false);
    router.refresh();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit user</DialogTitle>
          <DialogDescription>Changing the email changes the address used to sign in.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <TextField control={form.control} name="fullName" label="Full name" />
            <TextField control={form.control} name="email" label="Email" type="email" autoComplete="off" />
            <TextField control={form.control} name="phone" label="Phone (optional)" type="tel" />
            <SelectField
              control={form.control}
              name="roleId"
              label="Role"
              disabled={isSelf}
              description={isSelf ? "You cannot change your own role." : undefined}
              options={roles.map((r) => ({ value: r.id, label: r.name }))}
            />
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />}
              Save changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
