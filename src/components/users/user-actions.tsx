"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRoundIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, UserCheckIcon, UserXIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, errorMessage } from "@/lib/api/client";
import { CreateUserDialog, EditUserDialog, type EditableUser, type RoleOption } from "./user-form-dialog";
import { SetPasswordDialog } from "./set-password-dialog";

export function AddUserButton({ roles }: { roles: RoleOption[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon /> Add user
      </Button>
      <CreateUserDialog open={open} onOpenChange={setOpen} roles={roles} />
    </>
  );
}

export function UserRowActions({
  user,
  roles,
  isSelf,
}: {
  user: EditableUser & { isActive: boolean };
  roles: RoleOption[];
  isSelf: boolean;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"edit" | "password" | "status" | null>(null);
  const close = (o: boolean) => !o && setDialog(null);

  async function toggleActive() {
    try {
      await api(`/api/users/${user.id}/status`, { method: "POST", body: { isActive: !user.isActive } });
      toast.success(user.isActive ? `${user.fullName} can no longer sign in.` : `${user.fullName} can sign in again.`);
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${user.fullName}`}>
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDialog("edit")}>
            <PencilIcon /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog("password")}>
            <KeyRoundIcon /> Set password
          </DropdownMenuItem>
          {!isSelf && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant={user.isActive ? "destructive" : "default"} onSelect={() => setDialog("status")}>
                {user.isActive ? <UserXIcon /> : <UserCheckIcon />}
                {user.isActive ? "Deactivate" : "Activate"}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <EditUserDialog user={user} roles={roles} isSelf={isSelf} open={dialog === "edit"} onOpenChange={close} />
      <SetPasswordDialog userId={user.id} userName={user.fullName} open={dialog === "password"} onOpenChange={close} />
      <ConfirmDialog
        open={dialog === "status"}
        onOpenChange={close}
        title={user.isActive ? `Deactivate ${user.fullName}?` : `Activate ${user.fullName}?`}
        description={
          user.isActive
            ? "They will be signed out and unable to sign in. Their past sales and records are kept."
            : "They will be able to sign in again with their existing password."
        }
        confirmLabel={user.isActive ? "Deactivate" : "Activate"}
        destructive={user.isActive}
        onConfirm={toggleActive}
      />
    </>
  );
}
