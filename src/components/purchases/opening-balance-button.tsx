"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { TextareaField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { openingBalanceSchema } from "@/lib/validations/purchases";

/** Enter what the shop already owed this supplier before it started using the system. */
export function OpeningBalanceButton({ supplierId, supplierName, today }: { supplierId: string; supplierName: string; today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { form, submit } = useApiForm(openingBalanceSchema, { amount: "", asOfDate: today, notes: "" });

  const onSubmit = submit(async (values) => {
    await api(`/api/suppliers/${supplierId}/opening-balance`, { method: "POST", body: values });
    toast.success("Opening balance saved.");
    setOpen(false);
    form.reset();
    router.refresh();
  });

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <PlusIcon /> Set opening balance
      </Button>
      <Dialog open={open} onOpenChange={(o) => !form.formState.isSubmitting && setOpen(o)}>
        <DialogContent>
          <form onSubmit={onSubmit} noValidate className="space-y-4">
            <DialogHeader>
              <DialogTitle>Opening balance for {supplierName}</DialogTitle>
              <DialogDescription>
                What you already owed this supplier on the day you started using the system, from bills not entered here. Entered once; it is paid like any
                other bill.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="amount" label="Amount owed" inputMode="decimal" autoFocus />
              <TextField control={form.control} name="asOfDate" label="As of" placeholder="YYYY-MM-DD" />
              <div className="sm:col-span-2">
                <TextareaField control={form.control} name="notes" label="Notes (optional)" rows={2} />
              </div>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={form.formState.isSubmitting} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting && <Spinner />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
