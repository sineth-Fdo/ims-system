"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { updateOwnProfileSchema } from "@/lib/validations/users";

export function ProfileForm({ fullName, phone }: { fullName: string; phone: string | null }) {
  const router = useRouter();
  const { form, submit } = useApiForm(updateOwnProfileSchema, { fullName, phone: phone ?? "" });

  const onSubmit = submit(async (values) => {
    await api("/api/profile", { method: "PATCH", body: values });
    form.reset(values);
    toast.success("Profile saved.");
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <FieldGroup>
        <TextField control={form.control} name="fullName" label="Full name" />
        <TextField control={form.control} name="phone" label="Phone" type="tel" />
        <Button type="submit" className="w-full sm:w-auto" disabled={form.formState.isSubmitting || !form.formState.isDirty}>
          {form.formState.isSubmitting && <Spinner />}
          Save profile
        </Button>
      </FieldGroup>
    </form>
  );
}
