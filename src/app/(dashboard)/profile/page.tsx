import type { Metadata } from "next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";
import { NewPasswordForm } from "@/components/auth/new-password-form";
import { ProfileForm } from "@/components/users/profile-form";
import { requirePageUser } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: "My profile" };

export default async function ProfilePage() {
  const user = await requirePageUser();
  const profile = await prisma.userProfile.findUniqueOrThrow({ where: { id: user.id }, select: { phone: true } });

  return (
    <>
      <PageHeader title="My profile" description={`${user.email} · ${user.roleName}`} />
      <div className="grid max-w-4xl gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
            <CardDescription>Your email and role can only be changed by the owner.</CardDescription>
          </CardHeader>
          <CardContent>
            <ProfileForm fullName={user.fullName} phone={profile.phone} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Change password</CardTitle>
            <CardDescription>Use a password you don&apos;t use anywhere else.</CardDescription>
          </CardHeader>
          <CardContent>
            <NewPasswordForm />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
