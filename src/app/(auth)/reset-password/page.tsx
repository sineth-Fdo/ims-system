import type { Metadata } from "next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NewPasswordForm } from "@/components/auth/new-password-form";

export const metadata: Metadata = { title: "Choose a new password" };

/**
 * Reached from the reset email: /auth/confirm verified the link's token and created a session, so the
 * user is signed in here. Without a session, proxy.ts redirects to /login.
 */
export default function ResetPasswordPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Choose a new password</CardTitle>
        <CardDescription>You&apos;ll stay signed in after saving.</CardDescription>
      </CardHeader>
      <CardContent>
        <NewPasswordForm redirectTo="/dashboard" submitLabel="Save new password" />
      </CardContent>
    </Card>
  );
}
