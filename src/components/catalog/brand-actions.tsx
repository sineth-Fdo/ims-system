"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { MoreHorizontalIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { SwitchField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, errorMessage } from "@/lib/api/client";
import { brandInputSchema } from "@/lib/validations/catalog";

export type BrandView = { id: string; name: string; isActive: boolean; productCount: number };

function BrandDialog({ brand, open, onOpenChange }: { brand: BrandView | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const values = () => ({ name: brand?.name ?? "", isActive: brand?.isActive ?? true });
  const { form, submit } = useApiForm(brandInputSchema, values());

  useEffect(() => {
    if (open) form.reset(values());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opening
  }, [open, brand]);

  const onSubmit = submit(async (body) => {
    await api(brand ? `/api/brands/${brand.id}` : "/api/brands", { method: brand ? "PATCH" : "POST", body });
    toast.success(brand ? "Brand updated." : "Brand added.");
    onOpenChange(false);
    router.refresh();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{brand ? "Edit brand" : "Add brand"}</DialogTitle>
          <DialogDescription>The maker of the part, e.g. Denso, Bosch or Toyota Genuine.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <TextField control={form.control} name="name" label="Name" autoFocus />
            <SwitchField control={form.control} name="isActive" label="Active" description="Inactive brands can't be chosen for products." />
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />}
              {brand ? "Save changes" : "Add brand"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddBrandButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon /> Add brand
      </Button>
      <BrandDialog brand={null} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function BrandRowActions({ brand }: { brand: BrandView }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const close = (o: boolean) => !o && setDialog(null);

  async function remove() {
    try {
      await api(`/api/brands/${brand.id}`, { method: "DELETE" });
      toast.success(`"${brand.name}" deleted.`);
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
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${brand.name}`}>
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDialog("edit")}>
            <PencilIcon /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
            <Trash2Icon /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <BrandDialog brand={brand} open={dialog === "edit"} onOpenChange={close} />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={close}
        title={`Delete "${brand.name}"?`}
        description="Only brands that no product uses can be deleted. Otherwise, deactivate the brand instead."
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
      />
    </>
  );
}
