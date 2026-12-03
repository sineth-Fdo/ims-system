"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PencilIcon, PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SelectField, SwitchField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { paymentMethodInputSchema } from "@/lib/validations/payment-methods";

export type PaymentMethodView = {
  id: string;
  code: string;
  name: string;
  kind: "CASH" | "CARD" | "BANK_TRANSFER" | "CHEQUE" | "OTHER";
  isActive: boolean;
  isSystem: boolean;
  sortOrder: number;
};

const KIND_LABELS: Record<PaymentMethodView["kind"], string> = {
  CASH: "Cash",
  CARD: "Card",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  OTHER: "Other",
};

function PaymentMethodDialog({
  method,
  open,
  onOpenChange,
}: {
  method: PaymentMethodView | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const empty = { code: "", name: "", kind: "OTHER" as const, sortOrder: 10, isActive: true };
  const { form, submit } = useApiForm(paymentMethodInputSchema, empty);

  useEffect(() => {
    if (open) form.reset(method ? { code: method.code, name: method.name, kind: method.kind, sortOrder: method.sortOrder, isActive: method.isActive } : empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opening
  }, [open, method]);

  const onSubmit = submit(async (values) => {
    await api(method ? `/api/payment-methods/${method.id}` : "/api/payment-methods", {
      method: method ? "PATCH" : "POST",
      body: values,
    });
    toast.success(method ? "Payment method updated." : "Payment method added.");
    onOpenChange(false);
    router.refresh();
  });

  const locked = !!method?.isSystem;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{method ? "Edit payment method" : "Add payment method"}</DialogTitle>
          <DialogDescription>
            {locked ? "Built-in method: only the name and order can change." : "Shown as an option when taking payments."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="name" label="Name" autoFocus />
              <TextField control={form.control} name="code" label="Code" disabled={locked} description="e.g. EZCASH" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                control={form.control}
                name="kind"
                label="Type"
                disabled={locked}
                options={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))}
              />
              <TextField control={form.control} name="sortOrder" label="Display order" type="number" inputMode="numeric" />
            </div>
            {!locked && <SwitchField control={form.control} name="isActive" label="Active" description="Inactive methods are hidden at the till." />}
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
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
  );
}

export function PaymentMethodsCard({ methods, readOnly }: { methods: PaymentMethodView[]; readOnly: boolean }) {
  const [editing, setEditing] = useState<PaymentMethodView | null>(null);
  const [open, setOpen] = useState(false);

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Payment methods</CardTitle>
          <CardDescription>How customers can pay, and how the shop pays suppliers.</CardDescription>
        </div>
        {!readOnly && (
          <Button
            size="sm"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <PlusIcon /> Add
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                {!readOnly && <TableHead className="w-12"><span className="sr-only">Edit</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {methods.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="font-medium">
                    {m.name}
                    {m.isSystem && <span className="ml-2 text-xs text-muted-foreground">(built-in)</span>}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{m.code}</TableCell>
                  <TableCell>{KIND_LABELS[m.kind]}</TableCell>
                  <TableCell>
                    <Badge variant={m.isActive ? "outline" : "secondary"}>{m.isActive ? "Active" : "Inactive"}</Badge>
                  </TableCell>
                  {!readOnly && (
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit ${m.name}`}
                        onClick={() => {
                          setEditing(m);
                          setOpen(true);
                        }}
                      >
                        <PencilIcon />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
      <PaymentMethodDialog method={editing} open={open} onOpenChange={setOpen} />
    </Card>
  );
}
