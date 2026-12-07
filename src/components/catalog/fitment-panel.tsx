"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SelectField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, errorMessage } from "@/lib/api/client";
import { FITMENT_POSITION_LABELS, labelOptions } from "@/lib/catalog/constants";
import { vehicleLabel } from "@/lib/catalog/format";
import { compatibilityInputSchema } from "@/lib/validations/vehicles";
import type { FitmentPosition } from "@/generated/prisma/enums";

type Option = { value: string; label: string };
type VehicleLike = Parameters<typeof vehicleLabel>[0] & { id: string };

export type FitmentView = { id: string; position: FitmentPosition; notes: string | null; vehicle: VehicleLike & { isActive: boolean } };

function AddFitmentDialog({ productId, makes, open, onOpenChange }: { productId: string; makes: Option[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [makeId, setMakeId] = useState("");
  const [modelId, setModelId] = useState("");
  const [models, setModels] = useState<Option[]>([]);
  const [vehicles, setVehicles] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false);
  const empty = { vehicleId: "", position: "ANY" as const, notes: "" };
  const { form, submit } = useApiForm(compatibilityInputSchema, empty);

  async function chooseMake(id: string) {
    setMakeId(id);
    setModelId("");
    setVehicles([]);
    form.setValue("vehicleId", "");
    setLoading(true);
    try {
      const rows = await api<{ id: string; name: string }[]>(`/api/vehicles/models?makeId=${id}`);
      setModels(rows.map((m) => ({ value: m.id, label: m.name })));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  async function chooseModel(id: string) {
    setModelId(id);
    form.setValue("vehicleId", "");
    setLoading(true);
    try {
      const page = await api<{ rows: VehicleLike[] }>(`/api/vehicles?modelId=${id}&status=active&pageSize=100`);
      setVehicles(page.rows.map((v) => ({ value: v.id, label: vehicleLabel(v) })));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  const onSubmit = submit(async (values) => {
    await api(`/api/products/${productId}/fitments`, { method: "POST", body: values });
    toast.success("Vehicle added.");
    form.reset({ ...empty });
    onOpenChange(false);
    router.refresh();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a vehicle this part fits</DialogTitle>
          <DialogDescription>
            Missing a vehicle? Add it under <Link href="/vehicles" className="underline">Vehicles</Link> first.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="fit-make">Make</FieldLabel>
              <Select value={makeId} onValueChange={chooseMake}>
                <SelectTrigger id="fit-make" className="w-full">
                  <SelectValue placeholder="Select make…" />
                </SelectTrigger>
                <SelectContent>
                  {makes.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="fit-model">Model</FieldLabel>
              <Select value={modelId} onValueChange={chooseModel} disabled={!makeId || loading}>
                <SelectTrigger id="fit-model" className="w-full">
                  <SelectValue placeholder={makeId && !models.length && !loading ? "No models for this make yet" : "Select model…"} />
                </SelectTrigger>
                <SelectContent>
                  {models.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <SelectField
              control={form.control}
              name="vehicleId"
              label="Vehicle (years, chassis, engine)"
              options={vehicles}
              disabled={!modelId || loading}
              placeholder={modelId && !vehicles.length && !loading ? "No vehicles for this model yet" : "Select vehicle…"}
            />
            <SelectField control={form.control} name="position" label="Position" options={labelOptions(FITMENT_POSITION_LABELS)} />
            <TextField control={form.control} name="notes" label="Notes (optional)" placeholder="e.g. Only with ABS" />
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />}
              Add vehicle
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FitmentPanel({ productId, fitments, makes, canManage }: { productId: string; fitments: FitmentView[]; makes: Option[]; canManage: boolean }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<FitmentView | null>(null);

  async function remove() {
    if (!removing) return;
    try {
      await api(`/api/products/${productId}/fitments/${removing.id}`, { method: "DELETE" });
      toast.success("Vehicle removed.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  }

  return (
    <div className="space-y-4">
      {canManage && (
        <Button onClick={() => setAdding(true)}>
          <PlusIcon /> Add vehicle
        </Button>
      )}
      {fitments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No vehicles listed yet. Add the vehicles this part fits so it shows up in “Find parts by vehicle”.</p>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vehicle</TableHead>
                <TableHead>Position</TableHead>
                <TableHead className="hidden md:table-cell">Notes</TableHead>
                {canManage && <TableHead className="w-12"><span className="sr-only">Remove</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {fitments.map((f) => (
                <TableRow key={f.id}>
                  <TableCell>
                    {vehicleLabel(f.vehicle)}
                    {!f.vehicle.isActive && (
                      <Badge variant="secondary" className="ml-2">
                        Inactive vehicle
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{FITMENT_POSITION_LABELS[f.position]}</TableCell>
                  <TableCell className="hidden md:table-cell">{f.notes ?? "—"}</TableCell>
                  {canManage && (
                    <TableCell>
                      <Button variant="ghost" size="icon-sm" aria-label="Remove vehicle" onClick={() => setRemoving(f)}>
                        <Trash2Icon />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {canManage && <AddFitmentDialog productId={productId} makes={makes} open={adding} onOpenChange={setAdding} />}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this vehicle?"
        description={removing ? `${vehicleLabel(removing.vehicle)} will no longer be listed for this part.` : ""}
        confirmLabel="Remove"
        destructive
        onConfirm={remove}
      />
    </div>
  );
}
