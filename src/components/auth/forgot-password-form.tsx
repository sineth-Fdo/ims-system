"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { forgotPasswordSchema } from "@/lib/validations/auth";

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  const { form, submit } = useApiForm(forgotPasswordSchema, { email: "" });

  const onSubmit = submit(async (values) => {
    await api("/api/auth/forgot-password", { method: "POST", body: values });
    setSent(true);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Reset password</CardTitle>
        <CardDescription>We&apos;ll email you a link to choose a new password.</CardDescription>
      </CardHeader>
      <CardContent>
        {sent ? (
          <p className="text-sm">
            If an active account exists for that email, a reset link is on its way. The link can be used once.
          </p>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <FieldGroup>
              <TextField control={form.control} name="email" label="Email" type="email" autoComplete="username" autoFocus />
              <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting && <Spinner />}
                Send reset link
              </Button>
            </FieldGroup>
          </form>
        )}
        <p className="mt-4 text-center text-sm">
          <Link href="/login" className="text-muted-foreground underline-offset-4 hover:underline">
            Back to sign in
          </Link>
        </p>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          No email access? Ask the shop owner to set a new password for you.
        </p>
      </CardContent>
    </Card>
  );
}
