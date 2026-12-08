"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontalIcon, PencilIcon, PlusIcon, Settings2Icon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, errorMessage } from "@/lib/api/client";
import { FUEL_TYPE_LABELS, labelOptions, NONE, TRANSMISSION_LABELS } from "@/lib/catalog/constants";
import { vehicleLabel } from "@/lib/catalog/format";
import { engineInputSchema, makeInputSchema, modelInputSchema, vehicleInputSchema } from "@/lib/validations/vehicles";
import type { FuelType, Transmission } from "@/generated/prisma/enums";

export type MakeView = { id: string; name: string; isActive: boolean; modelCount: number };
export type ModelView = { id: string; name: string; isActive: boolean; makeId: string; vehicleCount: number };
export type EngineView = { id: string; code: string; capacityCc: number | null; fuelType: FuelType | null; notes: string | null; vehicleCount: number };
export type VehicleView = {
  id: string;
  modelId: string;
  generation: string | null;
  chassisCode: string | null;
  yearFrom: number;
  yearTo: number | null;
  engineId: string | null;
  fuelType: FuelType | null;
  transmission: Transmission | null;
  notes: string | null;
  isActive: boolean;
  model: { id: string; name: string; makeId: string; make: { id: string; name: string } };
  engine: { id: string; code: string } | null;
};

const withNone = (label: string, options: { value: string; label: string }[]) => [{ value: NONE, label }, ...options];

function DialogButtons({ submitting, label, onCancel }: { submitting: boolean; label: string; onCancel: () => void }) {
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

// ── Vehicle (variant) ──────────────────────────────────────────────────────

type VehicleLookups = { makes: MakeView[]; models: ModelView[]; engines: EngineView[] };

export function VehicleDialog({
  vehicle,
  open,
  onOpenChange,
  ...lookups
}: VehicleLookups & { vehicle: VehicleView | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{vehicle ? "Edit vehicle" : "Add vehicle"}</DialogTitle>
          <DialogDescription>A specific version of a model: its years, and optionally chassis code and engine.</DialogDescription>
        </DialogHeader>
        {/* Dialog content unmounts when closed, so the form starts fresh every time it opens. */}
        <VehicleForm vehicle={vehicle} {...lookups} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Lookups plus what was just added from inside the form (until the page's refreshed data arrives). */
function withAdded<T extends { id: string }>(list: T[], added: T[]): T[] {
  const ids = new Set(list.map((x) => x.id));
  return [...list, ...added.filter((x) => !ids.has(x.id))];
}

/** A small "+ New" button beside a field's label. */
function AddInlineButton({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="xs" className="-my-1 text-muted-foreground" disabled={disabled} onClick={onClick}>
      <PlusIcon /> {label}
    </Button>
  );
}

function VehicleForm({ vehicle, onDone, ...lookups }: VehicleLookups & { vehicle: VehicleView | null; onDone: () => void }) {
  const router = useRouter();
  const [makeId, setMakeId] = useState(vehicle?.model.makeId ?? "");
  // A make, model or engine missing from the lists can be added without leaving this form.
  const [adding, setAdding] = useState<"make" | "model" | "engine" | null>(null);
  const [added, setAdded] = useState<{ makes: MakeView[]; models: ModelView[]; engines: EngineView[] }>({ makes: [], models: [], engines: [] });
  const makes = withAdded(lookups.makes, added.makes);
  const models = withAdded(lookups.models, added.models);
  const engines = withAdded(lookups.engines, added.engines);
  const { form, submit } = useApiForm(vehicleInputSchema, {
    modelId: vehicle?.modelId ?? "",
    generation: vehicle?.generation ?? "",
    chassisCode: vehicle?.chassisCode ?? "",
    yearFrom: vehicle ? String(vehicle.yearFrom) : "",
    yearTo: vehicle?.yearTo ? String(vehicle.yearTo) : "",
    engineId: vehicle?.engineId ?? NONE,
    fuelType: vehicle?.fuelType ?? NONE,
    transmission: vehicle?.transmission ?? NONE,
    notes: vehicle?.notes ?? "",
    isActive: vehicle?.isActive ?? true,
  });

  const onSubmit = submit(async (body) => {
    await api(vehicle ? `/api/vehicles/${vehicle.id}` : "/api/vehicles", { method: vehicle ? "PATCH" : "POST", body });
    toast.success(vehicle ? "Vehicle updated." : "Vehicle added.");
    onDone();
    router.refresh();
  });

  const makeModels = models.filter((m) => m.makeId === makeId && (m.isActive || m.id === vehicle?.modelId));

  return (
    <>
      <form onSubmit={onSubmit} noValidate>
        <FieldGroup className="grid gap-4 md:grid-cols-2">
          <Field>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="vehicle-make">Make</FieldLabel>
              <AddInlineButton label="New make" onClick={() => setAdding("make")} />
            </div>
            <Select
              value={makeId}
              onValueChange={(v) => {
                setMakeId(v);
                form.setValue("modelId", "");
              }}
            >
              <SelectTrigger id="vehicle-make" className="w-full">
                <SelectValue placeholder="Select make…" />
              </SelectTrigger>
              <SelectContent>
                {makes
                  .filter((m) => m.isActive || m.id === vehicle?.model.makeId)
                  .map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <SelectField
            control={form.control}
            name="modelId"
            label="Model"
            disabled={!makeId}
            placeholder={makeId && !makeModels.length ? "No models yet: add one" : "Select model…"}
            options={makeModels.map((m) => ({ value: m.id, label: m.name }))}
            labelAction={<AddInlineButton label="New model" disabled={!makeId} onClick={() => setAdding("model")} />}
          />
          <TextField control={form.control} name="yearFrom" label="From year" inputMode="numeric" placeholder="e.g. 2012" />
          <TextField control={form.control} name="yearTo" label="To year" inputMode="numeric" placeholder="Blank = still produced" />
          <TextField control={form.control} name="chassisCode" label="Chassis code (optional)" placeholder="e.g. NZE161" />
          <TextField control={form.control} name="generation" label="Generation / version (optional)" placeholder="e.g. E160, facelift" />
          <SelectField
            control={form.control}
            name="engineId"
            label="Engine (optional)"
            options={withNone("Not specified", engines.map((e) => ({ value: e.id, label: e.capacityCc ? `${e.code} (${e.capacityCc} cc)` : e.code })))}
            labelAction={<AddInlineButton label="New engine" onClick={() => setAdding("engine")} />}
          />
          <SelectField control={form.control} name="fuelType" label="Fuel (optional)" options={withNone("Not specified", labelOptions(FUEL_TYPE_LABELS))} />
          <SelectField
            control={form.control}
            name="transmission"
            label="Transmission (optional)"
            options={withNone("Not specified", labelOptions(TRANSMISSION_LABELS))}
          />
          <SwitchField control={form.control} name="isActive" label="Active" description="Inactive vehicles can't be chosen for new fitments." />
          <div className="md:col-span-2">
            <TextareaField control={form.control} name="notes" label="Notes (optional)" rows={2} />
          </div>
        </FieldGroup>
        <p className="mt-4 text-xs text-muted-foreground">
          <Link href="/vehicles?tab=makes" className="inline-flex items-center gap-1 underline-offset-4 hover:underline" onClick={onDone}>
            <Settings2Icon className="size-3.5" aria-hidden /> Manage makes, models and engines
          </Link>{" "}
          (rename, hide or delete the ones you don&apos;t use).
        </p>
        <DialogButtons submitting={form.formState.isSubmitting} label={vehicle ? "Save changes" : "Add vehicle"} onCancel={onDone} />
      </form>
      {/* Outside the <form> above, so their submit events never reach it. */}
      <MakeDialog
        make={null}
        open={adding === "make"}
        onOpenChange={(o) => !o && setAdding(null)}
        onSaved={(make) => {
          setAdded((a) => ({ ...a, makes: [...a.makes, { ...make, modelCount: 0 }] }));
          setMakeId(make.id);
          form.setValue("modelId", "");
        }}
      />
      <ModelDialog
        model={null}
        makeId={makeId}
        makes={makes}
        open={adding === "model"}
        onOpenChange={(o) => !o && setAdding(null)}
        onSaved={(model) => {
          setAdded((a) => ({ ...a, models: [...a.models, { ...model, vehicleCount: 0 }] }));
          setMakeId(model.makeId);
          form.setValue("modelId", model.id, { shouldValidate: true });
        }}
      />
      <EngineDialog
        engine={null}
        open={adding === "engine"}
        onOpenChange={(o) => !o && setAdding(null)}
        onSaved={(engine) => {
          setAdded((a) => ({ ...a, engines: [...a.engines, { ...engine, vehicleCount: 0 }] }));
          form.setValue("engineId", engine.id);
        }}
      />
    </>
  );
}

export function AddVehicleButton(props: { makes: MakeView[]; models: ModelView[]; engines: EngineView[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon /> Add vehicle
      </Button>
      <VehicleDialog vehicle={null} {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function VehicleRowActions({ vehicle, ...props }: { vehicle: VehicleView; makes: MakeView[]; models: ModelView[]; engines: EngineView[] }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const close = (o: boolean) => !o && setDialog(null);

  async function remove() {
    try {
      await api(`/api/vehicles/${vehicle.id}`, { method: "DELETE" });
      toast.success("Vehicle deleted.");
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
          <Button variant="ghost" size="icon-sm" aria-label="Vehicle actions">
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
      <VehicleDialog vehicle={vehicle} {...props} open={dialog === "edit"} onOpenChange={close} />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={close}
        title="Delete this vehicle?"
        description={`${vehicleLabel(vehicle)}. Vehicles that parts are listed for can't be deleted; deactivate them instead.`}
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
      />
    </>
  );
}

// ── Makes & models ─────────────────────────────────────────────────────────

type SavedMake = { id: string; name: string; isActive: boolean };
type SavedModel = { id: string; name: string; isActive: boolean; makeId: string };
type SavedEngine = Omit<EngineView, "vehicleCount">;

export function MakeDialog({
  make,
  open,
  onOpenChange,
  onSaved,
}: {
  make: MakeView | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Called with the saved make (e.g. to select a make just added). */
  onSaved?: (make: SavedMake) => void;
}) {
  const router = useRouter();
  const values = () => ({ name: make?.name ?? "", isActive: make?.isActive ?? true });
  const { form, submit } = useApiForm(makeInputSchema, values());
  useEffect(() => {
    if (open) form.reset(values());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opening
  }, [open, make]);
  const onSubmit = submit(async (body) => {
    const saved = await api<SavedMake>(make ? `/api/vehicles/makes/${make.id}` : "/api/vehicles/makes", { method: make ? "PATCH" : "POST", body });
    toast.success(make ? "Make updated." : "Make added.");
    onSaved?.(saved);
    onOpenChange(false);
    router.refresh();
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{make ? "Edit make" : "Add make"}</DialogTitle>
          <DialogDescription>The vehicle manufacturer, e.g. Toyota or Bajaj.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <TextField control={form.control} name="name" label="Name" autoFocus />
            <SwitchField control={form.control} name="isActive" label="Active" />
          </FieldGroup>
          <DialogButtons submitting={form.formState.isSubmitting} label={make ? "Save changes" : "Add make"} onCancel={() => onOpenChange(false)} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ModelDialog({
  model,
  makeId,
  makes,
  open,
  onOpenChange,
  onSaved,
}: {
  model: ModelView | null;
  makeId: string;
  makes: MakeView[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSaved?: (model: SavedModel) => void;
}) {
  const router = useRouter();
  const values = () => ({ makeId: model?.makeId ?? makeId, name: model?.name ?? "", isActive: model?.isActive ?? true });
  const { form, submit } = useApiForm(modelInputSchema, values());
  useEffect(() => {
    if (open) form.reset(values());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opening
  }, [open, model, makeId]);
  const onSubmit = submit(async (body) => {
    const saved = await api<SavedModel>(model ? `/api/vehicles/models/${model.id}` : "/api/vehicles/models", { method: model ? "PATCH" : "POST", body });
    toast.success(model ? "Model updated." : "Model added.");
    onSaved?.(saved);
    onOpenChange(false);
    router.refresh();
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{model ? "Edit model" : "Add model"}</DialogTitle>
          <DialogDescription>For example Axio, Vitz or Pulsar 150.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <SelectField control={form.control} name="makeId" label="Make" options={makes.map((m) => ({ value: m.id, label: m.name }))} />
            <TextField control={form.control} name="name" label="Model name" autoFocus />
            <SwitchField control={form.control} name="isActive" label="Active" />
          </FieldGroup>
          <DialogButtons submitting={form.formState.isSubmitting} label={model ? "Save changes" : "Add model"} onCancel={() => onOpenChange(false)} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Engines ────────────────────────────────────────────────────────────────

export function EngineDialog({
  engine,
  open,
  onOpenChange,
  onSaved,
}: {
  engine: EngineView | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSaved?: (engine: SavedEngine) => void;
}) {
  const router = useRouter();
  const values = () => ({
    code: engine?.code ?? "",
    capacityCc: engine?.capacityCc ? String(engine.capacityCc) : "",
    fuelType: engine?.fuelType ?? NONE,
    notes: engine?.notes ?? "",
  });
  const { form, submit } = useApiForm(engineInputSchema, values());
  useEffect(() => {
    if (open) form.reset(values());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opening
  }, [open, engine]);
  const onSubmit = submit(async (body) => {
    const saved = await api<SavedEngine>(engine ? `/api/vehicles/engines/${engine.id}` : "/api/vehicles/engines", { method: engine ? "PATCH" : "POST", body });
    toast.success(engine ? "Engine updated." : "Engine added.");
    onSaved?.(saved);
    onOpenChange(false);
    router.refresh();
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{engine ? "Edit engine" : "Add engine"}</DialogTitle>
          <DialogDescription>Engines are shared: the same engine can be fitted to several models.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <TextField control={form.control} name="code" label="Engine code" placeholder="e.g. 1NZ-FE" autoFocus />
            <TextField control={form.control} name="capacityCc" label="Capacity in cc (optional)" inputMode="numeric" placeholder="e.g. 1496" />
            <SelectField control={form.control} name="fuelType" label="Fuel (optional)" options={withNone("Not specified", labelOptions(FUEL_TYPE_LABELS))} />
            <TextField control={form.control} name="notes" label="Notes (optional)" />
          </FieldGroup>
          <DialogButtons submitting={form.formState.isSubmitting} label={engine ? "Save changes" : "Add engine"} onCancel={() => onOpenChange(false)} />
        </form>
      </DialogContent>
    </Dialog>
  );
}
