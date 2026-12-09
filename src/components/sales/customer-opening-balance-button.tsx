"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWatch } from "react-hook-form";
import { PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { DateField, MoneyField, TextareaField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { addDays, formatDateOnly, isDateOnly } from "@/lib/dates";
import { customerOpeningBalanceSchema } from "@/lib/validations/credit";

/** Enter what a customer already owed before the shop started using the system (credit.adjust). */
export function CustomerOpeningBalanceButton({
  customerId,
  customerName,
  today,
  creditDays,
}: {
  customerId: string;
  customerName: string;
  today: string;
  /** The customer's credit period, for the due-date hint. */
  creditDays: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { form, submit } = useApiForm(customerOpeningBalanceSchema, { amount: "", asOfDate: today, dueDate: "", notes: "" });
  const asOfDate = useWatch({ control: form.control, name: "asOfDate" })?.trim() ?? "";
  const defaultDue = isDateOnly(asOfDate) ? ` (${formatDateOnly(addDays(asOfDate, creditDays))})` : "";

  const onSubmit = submit(async (values) => {
    await api(`/api/customers/${customerId}/opening-balance`, { method: "POST", body: values });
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
              <DialogTitle>Opening balance for {customerName}</DialogTitle>
              <DialogDescription>
                What this customer already owed you on the day you started using the system (from your old books). Entered once; they pay it like any other
                invoice, and it counts towards their credit limit.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <MoneyField control={form.control} name="amount" label="Amount owed" autoFocus />
              <DateField control={form.control} name="asOfDate" label="As of" today={today} max={today} />
              <div className="sm:col-span-2">
                <DateField
                  control={form.control}
                  name="dueDate"
                  label="Due date (optional)"
                  today={today}
                  min={isDateOnly(asOfDate) ? asOfDate : undefined}
                  clearable
                  placeholder="Use the customer's credit days"
                  description={`Blank: ${creditDays} days after the as of date${defaultDue}. A due date already past shows as overdue straight away.`}
                />
              </div>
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
