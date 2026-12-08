"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PencilIcon, PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { MoneyField, SwitchField, TextareaField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, ApiError } from "@/lib/api/client";
import { customerInputSchema, supplierInputSchema, type CustomerInput } from "@/lib/validations/parties";

export type SupplierView = {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  paymentTermsDays: number | null;
  notes: string | null;
  isActive: boolean;
};

export type CustomerView = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  creditLimit: string | null;
  creditDays: number | null;
  notes: string | null;
  isActive: boolean;
};

function Footer({ submitting, label, onCancel }: { submitting: boolean; label: string; onCancel: () => void }) {
  return (
    <DialogFooter className="mt-6">
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" disabled={submitting}>
        {submitting && <Spinner />}
        {label}
      </Button>
    </DialogFooter>
  );
}

// ── Suppliers ──────────────────────────────────────────────────────────────

export function SupplierDialog({ supplier, open, onOpenChange }: { supplier: SupplierView | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const values = () => ({
    name: supplier?.name ?? "",
    contactPerson: supplier?.contactPerson ?? "",
    phone: supplier?.phone ?? "",
    email: supplier?.email ?? "",
    address: supplier?.address ?? "",
    paymentTermsDays: supplier?.paymentTermsDays != null ? String(supplier.paymentTermsDays) : "",
    notes: supplier?.notes ?? "",
    isActive: supplier?.isActive ?? true,
  });
  const { form, submit } = useApiForm(supplierInputSchema, values());
  useEffect(() => {
    if (open) form.reset(values());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opening
  }, [open, supplier]);

  const onSubmit = submit(async (body) => {
    const saved = await api<{ id: string; code: string }>(supplier ? `/api/suppliers/${supplier.id}` : "/api/suppliers", {
      method: supplier ? "PATCH" : "POST",
      body,
    });
    toast.success(supplier ? "Supplier saved." : `Supplier ${saved.code} added.`);
    onOpenChange(false);
    if (supplier) router.refresh();
    else router.push(`/suppliers/${saved.id}`);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{supplier ? "Edit supplier" : "Add supplier"}</DialogTitle>
          <DialogDescription>{supplier ? "Changes apply to future purchases." : "A supplier code (SUP-0001) is assigned automatically."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <TextField control={form.control} name="name" label="Business name" autoFocus />
            </div>
            <TextField control={form.control} name="contactPerson" label="Contact person (optional)" />
            <TextField control={form.control} name="phone" label="Phone (optional)" type="tel" />
            <TextField control={form.control} name="email" label="Email (optional)" type="email" />
            <TextField
              control={form.control}
              name="paymentTermsDays"
              label="Payment terms in days (optional)"
              inputMode="numeric"
              description="How long the shop has to pay, e.g. 30."
            />
            <div className="md:col-span-2">
              <TextareaField control={form.control} name="address" label="Address (optional)" rows={2} />
            </div>
            <div className="md:col-span-2">
              <TextareaField control={form.control} name="notes" label="Notes (optional)" rows={2} />
            </div>
            <SwitchField control={form.control} name="isActive" label="Active" description="Inactive suppliers can't be chosen for new purchases." />
          </FieldGroup>
          <Footer submitting={form.formState.isSubmitting} label={supplier ? "Save changes" : "Add supplier"} onCancel={() => onOpenChange(false)} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Customers ──────────────────────────────────────────────────────────────

type Match = { id: string; code: string; name: string };

export type CreatedCustomer = { id: string; code: string; name: string; phone: string | null };

export function CustomerDialog({
  customer,
  open,
  onOpenChange,
  onCreated,
  initialName,
}: {
  customer: CustomerView | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** When adding: called with the new customer instead of opening its page (e.g. at the till). */
  onCreated?: (customer: CreatedCustomer) => void;
  /** When adding: prefill the name (e.g. what was typed in a search box). */
  initialName?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<{ values: CustomerInput; matches: Match[] } | null>(null);
  const values = () => ({
    name: customer?.name ?? initialName ?? "",
    phone: customer?.phone ?? "",
    email: customer?.email ?? "",
    address: customer?.address ?? "",
    creditLimit: customer?.creditLimit ?? "",
    creditDays: customer?.creditDays != null ? String(customer.creditDays) : "",
    notes: customer?.notes ?? "",
    isActive: customer?.isActive ?? true,
    confirmDuplicatePhone: false,
  });
  const { form, submit } = useApiForm(customerInputSchema, values());
  useEffect(() => {
    if (open) form.reset(values());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opening
  }, [open, customer]);

  async function save(body: CustomerInput) {
    const saved = await api<CreatedCustomer>(customer ? `/api/customers/${customer.id}` : "/api/customers", {
      method: customer ? "PATCH" : "POST",
      body,
    });
    toast.success(customer ? "Customer saved." : `Customer ${saved.code} added.`);
    onOpenChange(false);
    if (customer) router.refresh();
    else if (onCreated) onCreated({ id: saved.id, code: saved.code, name: saved.name, phone: saved.phone });
    else router.push(`/customers/${saved.id}`);
  }

  const onSubmit = submit(async (body) => {
    try {
      await save(body);
    } catch (error) {
      if (error instanceof ApiError && error.code === "PHONE_IN_USE") {
        setPending({ values: body, matches: (error.details?.matches as Match[]) ?? [] });
        return;
      }
      throw error;
    }
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{customer ? "Edit customer" : "Add customer"}</DialogTitle>
            <DialogDescription>
              {customer ? "Walk-in customers don't need a record." : "A customer code (CUS-0001) is assigned automatically. Walk-in customers don't need a record."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} noValidate>
            <FieldGroup className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <TextField control={form.control} name="name" label="Name" autoFocus />
              </div>
              <TextField control={form.control} name="phone" label="Phone (optional)" type="tel" />
              <TextField control={form.control} name="email" label="Email (optional)" type="email" />
              <MoneyField
                control={form.control}
                name="creditLimit"
                label="Credit limit (optional)"
                placeholder="Blank = no credit"
                description="Maximum the customer may owe. Enforced once credit sales are enabled."
              />
              <TextField control={form.control} name="creditDays" label="Credit days (optional)" inputMode="numeric" description="Blank = shop default." />
              <div className="md:col-span-2">
                <TextareaField control={form.control} name="address" label="Address (optional)" rows={2} />
              </div>
              <div className="md:col-span-2">
                <TextareaField control={form.control} name="notes" label="Notes (optional)" rows={2} />
              </div>
              <SwitchField control={form.control} name="isActive" label="Active" description="Inactive customers can't be chosen for new sales." />
            </FieldGroup>
            <Footer submitting={form.formState.isSubmitting} label={customer ? "Save changes" : "Add customer"} onCancel={() => onOpenChange(false)} />
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(o) => !o && setPending(null)}
        title="This phone number is already used"
        description={
          <span className="block space-y-2">
            <span className="block">It belongs to:</span>
            {pending?.matches.map((m) => (
              <span key={m.id} className="block font-medium text-foreground">
                {m.code} · {m.name}
              </span>
            ))}
            <span className="block">Is this a different person (for example, family or the same business)? Save anyway?</span>
          </span>
        }
        confirmLabel="Save anyway"
        onConfirm={async () => {
          if (!pending) return;
          try {
            await save({ ...pending.values, confirmDuplicatePhone: true });
          } catch (error) {
            toast.error(error instanceof ApiError ? error.message : "Could not save the customer.");
            throw error;
          }
        }}
      />
    </>
  );
}

// ── Buttons ────────────────────────────────────────────────────────────────

export function AddSupplierButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon /> Add supplier
      </Button>
      <SupplierDialog supplier={null} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function EditSupplierButton({ supplier }: { supplier: SupplierView }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <PencilIcon /> Edit
      </Button>
      <SupplierDialog supplier={supplier} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function AddCustomerButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon /> Add customer
      </Button>
      <CustomerDialog customer={null} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function EditCustomerButton({ customer }: { customer: CustomerView }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <PencilIcon /> Edit
      </Button>
      <CustomerDialog customer={customer} open={open} onOpenChange={setOpen} />
    </>
  );
}
