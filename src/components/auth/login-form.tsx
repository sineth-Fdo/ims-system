"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { loginSchema } from "@/lib/validations/auth";

/** Only allow in-app relative redirects after login (prevents open-redirect abuse). */
function safeNext(value: string | null) {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : "/dashboard";
}

const MESSAGES: Record<string, string> = {
  link_expired: "That link is invalid or has expired. Please request a new one.",
};

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { form, submit } = useApiForm(loginSchema, { email: "", password: "" });
  const notice = MESSAGES[searchParams.get("error") ?? ""];

  const onSubmit = submit(async (values) => {
    await api("/api/auth/login", { method: "POST", body: values });
    router.replace(safeNext(searchParams.get("next")));
    router.refresh();
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Sign in</CardTitle>
        <CardDescription>Use the account the shop owner created for you.</CardDescription>
      </CardHeader>
      <CardContent>
        {notice && <p className="mb-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive">{notice}</p>}
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <TextField control={form.control} name="email" label="Email" type="email" autoComplete="username" autoFocus />
            <TextField control={form.control} name="password" label="Password" type="password" autoComplete="current-password" />
            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />}
              Sign in
            </Button>
            <Link href="/forgot-password" className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline">
              Forgot your password?
            </Link>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
