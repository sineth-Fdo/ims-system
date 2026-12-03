"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { newPasswordSchema } from "@/lib/validations/auth";

/** Used on the reset-password page (after the email link) and on the profile page. */
export function NewPasswordForm({ redirectTo, submitLabel = "Change password" }: { redirectTo?: string; submitLabel?: string }) {
  const router = useRouter();
  const { form, submit } = useApiForm(newPasswordSchema, { password: "", confirmPassword: "" });

  const onSubmit = submit(async (values) => {
    await api("/api/auth/password", { method: "POST", body: values });
    toast.success("Password changed.");
    form.reset();
    if (redirectTo) router.replace(redirectTo);
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <FieldGroup>
        <TextField
          control={form.control}
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          description="At least 8 characters, with letters and numbers."
        />
        <TextField control={form.control} name="confirmPassword" label="Confirm new password" type="password" autoComplete="new-password" />
        <Button type="submit" disabled={form.formState.isSubmitting} className="w-full sm:w-auto">
          {form.formState.isSubmitting && <Spinner />}
          {submitLabel}
        </Button>
      </FieldGroup>
    </form>
  );
}
