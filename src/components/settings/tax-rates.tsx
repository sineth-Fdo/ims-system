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
import { SwitchField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { taxRateInputSchema, type TaxRateFormValues } from "@/lib/validations/sales";

export type TaxRateView = { id: string; name: string; rate: string; isDefault: boolean; isActive: boolean; productCount: number };

function TaxRateDialog({ rate, open, onOpenChange }: { rate: TaxRateView | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const empty: TaxRateFormValues = { name: "", rate: "", isDefault: false, isActive: true };
  const { form, submit } = useApiForm(taxRateInputSchema, empty);

  useEffect(() => {
    if (open) form.reset(rate ? { name: rate.name, rate: rate.rate, isDefault: rate.isDefault, isActive: rate.isActive } : empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opening
  }, [open, rate]);

  const onSubmit = submit(async (values) => {
    await api(rate ? `/api/tax-rates/${rate.id}` : "/api/tax-rates", { method: rate ? "PATCH" : "POST", body: values });
    toast.success(rate ? "Tax rate saved. New sales use it from now on." : "Tax rate added.");
    onOpenChange(false);
    router.refresh();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{rate ? "Edit tax rate" : "Add tax rate"}</DialogTitle>
          <DialogDescription>Changing a rate affects new sales only. Past invoices keep the rate they were charged.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="name" label="Name" autoFocus placeholder="e.g. VAT" />
              <TextField control={form.control} name="rate" label="Rate (%)" inputMode="decimal" placeholder="e.g. 18" />
            </div>
            <SwitchField control={form.control} name="isDefault" label="Default rate" description="Used for products that don't name their own rate." />
            <SwitchField
              control={form.control}
              name="isActive"
              label="Active"
              description={rate && rate.productCount > 0 ? `${rate.productCount} products use this rate; if inactive they use the default rate.` : "Inactive rates can't be chosen for products."}
            />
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

export function TaxRatesCard({ rates, readOnly, taxEnabled }: { rates: TaxRateView[]; readOnly: boolean; taxEnabled: boolean }) {
  const [editing, setEditing] = useState<TaxRateView | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Tax rates</CardTitle>
          <CardDescription>
            {taxEnabled
              ? "A product uses its own rate, otherwise the default. Add a 0% rate for exempt products."
              : "Tax is switched off, so these rates aren't charged yet."}
          </CardDescription>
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
        {rates.length === 0 ? (
          <p className="text-sm text-muted-foreground">No tax rates yet.{taxEnabled ? " With tax on and no rate, no tax is charged." : ""}</p>
        ) : (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead className="text-right">Products</TableHead>
                  <TableHead>Status</TableHead>
                  {!readOnly && (
                    <TableHead className="w-12">
                      <span className="sr-only">Edit</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rates.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">
                      {r.name}
                      {r.isDefault && (
                        <Badge variant="secondary" className="ml-2">
                          Default
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.rate}%</TableCell>
                    <TableCell className="text-right tabular-nums">{r.productCount}</TableCell>
                    <TableCell>
                      <Badge variant={r.isActive ? "outline" : "secondary"}>{r.isActive ? "Active" : "Inactive"}</Badge>
                    </TableCell>
                    {!readOnly && (
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Edit ${r.name}`}
                          onClick={() => {
                            setEditing(r);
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
        )}
      </CardContent>
      <TaxRateDialog rate={editing} open={open} onOpenChange={setOpen} />
    </Card>
  );
}
