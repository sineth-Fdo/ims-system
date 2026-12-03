import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  // LoginForm reads ?next= and ?error= from the URL, so it renders inside Suspense.
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
