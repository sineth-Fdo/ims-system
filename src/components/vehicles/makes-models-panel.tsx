"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/states";
import { api, errorMessage } from "@/lib/api/client";
import { FUEL_TYPE_LABELS } from "@/lib/catalog/constants";
import { EngineDialog, MakeDialog, ModelDialog, type EngineView, type MakeView, type ModelView } from "./vehicle-dialogs";

type Deleting =
  | { kind: "make"; id: string; name: string; models: number }
  | { kind: "model"; id: string; name: string }
  | { kind: "engine"; id: string; name: string };

const DELETE_URL = { make: "/api/vehicles/makes", model: "/api/vehicles/models", engine: "/api/vehicles/engines" } as const;

/** Confirm-and-delete for makes, models and engines (the server refuses anything still in use). */
function useDelete() {
  const router = useRouter();
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const dialog = deleting && (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && setDeleting(null)}
      title={`Delete ${deleting.name}?`}
      description={
        deleting.kind === "make" && deleting.models > 0
          ? `Its ${deleting.models} model(s) are deleted with it. None of them has vehicles, so no product loses a fitment. This can't be undone; deactivate it instead to only hide it.`
          : "Nothing uses it, so no product loses a fitment. This can't be undone; deactivate it instead to only hide it."
      }
      confirmLabel="Delete"
      destructive
      onConfirm={async () => {
        try {
          await api(`${DELETE_URL[deleting.kind]}/${deleting.id}`, { method: "DELETE" });
          toast.success(`${deleting.name} deleted.`);
          setDeleting(null);
          router.refresh();
        } catch (error) {
          toast.error(errorMessage(error));
          throw error;
        }
      }}
    />
  );
  return { setDeleting, dialog };
}

/** A delete button that, when the item is in use, stays disabled and says why. */
function DeleteButton({ label, inUse, onClick }: { label: string; inUse: string | null; onClick: () => void }) {
  // A disabled button gets no pointer events, so the explanation sits on a wrapper.
  return (
    <span title={inUse ?? undefined} className="inline-flex">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={inUse ? `${label}: ${inUse}` : label}
        title={inUse ? undefined : label}
        disabled={!!inUse}
        onClick={onClick}
        className="text-muted-foreground hover:text-destructive"
      >
        <Trash2Icon />
      </Button>
    </span>
  );
}

export function MakesModelsPanel({ makes, models, canManage }: { makes: MakeView[]; models: ModelView[]; canManage: boolean }) {
  const [makeDialog, setMakeDialog] = useState<{ make: MakeView | null } | null>(null);
  const [modelDialog, setModelDialog] = useState<{ model: ModelView | null; makeId: string } | null>(null);
  const [search, setSearch] = useState("");
  const { setDeleting, dialog } = useDelete();

  const term = search.trim().toLowerCase();
  const shown = term
    ? makes.filter((make) => make.name.toLowerCase().includes(term) || models.some((m) => m.makeId === make.id && m.name.toLowerCase().includes(term)))
    : makes;
  const hidden = makes.filter((m) => !m.isActive).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {canManage && (
            <Button onClick={() => setMakeDialog({ make: null })}>
              <PlusIcon /> Add make
            </Button>
          )}
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a make or model…" aria-label="Find a make or model" className="pl-8 sm:w-64" />
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {makes.length} {makes.length === 1 ? "make" : "makes"}
          {hidden > 0 && ` · ${hidden} inactive (hidden when adding vehicles)`}
        </p>
      </div>
      {canManage && (
        <p className="text-xs text-muted-foreground">
          The starter makes are only a beginning: rename them, deactivate the ones you don&apos;t sell parts for (they disappear from the lists but keep their
          history), or delete them while no vehicle uses them.
        </p>
      )}
      {shown.length === 0 ? (
        <EmptyState title={term ? "No make or model matches your search" : "No makes yet"} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((make) => {
            const makeModels = models.filter((m) => m.makeId === make.id);
            const vehicles = makeModels.reduce((n, m) => n + m.vehicleCount, 0);
            return (
              <Card key={make.id} className={make.isActive ? undefined : "opacity-70"}>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2">
                    {make.name}
                    {!make.isActive && <Badge variant="secondary">Inactive</Badge>}
                  </CardTitle>
                  {canManage && (
                    <div className="flex gap-1">
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${make.name}`} title="Rename or deactivate" onClick={() => setMakeDialog({ make })}>
                        <PencilIcon />
                      </Button>
                      <DeleteButton
                        label={`Delete ${make.name}`}
                        inUse={vehicles > 0 ? `Can't delete: ${vehicles} vehicle(s) use this make. Deactivate it instead.` : null}
                        onClick={() => setDeleting({ kind: "make", id: make.id, name: make.name, models: makeModels.length })}
                      />
                      <Button variant="outline" size="sm" onClick={() => setModelDialog({ model: null, makeId: make.id })}>
                        <PlusIcon /> Model
                      </Button>
                    </div>
                  )}
                </CardHeader>
                <CardContent>
                  {makeModels.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No models yet.</p>
                  ) : (
                    <ul className="divide-y">
                      {makeModels.map((model) => (
                        <li key={model.id} className="flex items-center justify-between gap-2 py-1.5">
                          <span className={model.isActive ? undefined : "text-muted-foreground"}>
                            {model.name}
                            <span className="ml-2 text-xs text-muted-foreground">{model.vehicleCount} vehicle(s)</span>
                            {!model.isActive && <span className="ml-2 text-xs">(inactive)</span>}
                          </span>
                          {canManage && (
                            <span className="flex shrink-0 gap-1">
                              <Button variant="ghost" size="icon-sm" aria-label={`Edit ${model.name}`} onClick={() => setModelDialog({ model, makeId: make.id })}>
                                <PencilIcon />
                              </Button>
                              <DeleteButton
                                label={`Delete ${model.name}`}
                                inUse={model.vehicleCount > 0 ? `Can't delete: ${model.vehicleCount} vehicle(s) use this model. Deactivate it instead.` : null}
                                onClick={() => setDeleting({ kind: "model", id: model.id, name: `${make.name} ${model.name}` })}
                              />
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      <MakeDialog make={makeDialog?.make ?? null} open={makeDialog !== null} onOpenChange={(o) => !o && setMakeDialog(null)} />
      <ModelDialog
        model={modelDialog?.model ?? null}
        makeId={modelDialog?.makeId ?? ""}
        makes={makes}
        open={modelDialog !== null}
        onOpenChange={(o) => !o && setModelDialog(null)}
      />
      {dialog}
    </div>
  );
}

export function EnginesPanel({ engines, canManage }: { engines: EngineView[]; canManage: boolean }) {
  const [dialog, setDialog] = useState<{ engine: EngineView | null } | null>(null);
  const { setDeleting, dialog: deleteDialog } = useDelete();
  return (
    <div className="space-y-4">
      {canManage && (
        <Button onClick={() => setDialog({ engine: null })}>
          <PlusIcon /> Add engine
        </Button>
      )}
      {engines.length === 0 ? (
        <EmptyState title="No engines yet" description="Add engine codes such as 1NZ-FE to narrow parts searches by engine." />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Engine code</TableHead>
                <TableHead>Capacity</TableHead>
                <TableHead>Fuel</TableHead>
                <TableHead className="text-right">Vehicles</TableHead>
                {canManage && (
                  <TableHead className="w-20">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {engines.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="font-mono">{e.code}</TableCell>
                  <TableCell>{e.capacityCc ? `${e.capacityCc} cc` : "—"}</TableCell>
                  <TableCell>{e.fuelType ? FUEL_TYPE_LABELS[e.fuelType] : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.vehicleCount}</TableCell>
                  {canManage && (
                    <TableCell>
                      <span className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon-sm" aria-label={`Edit ${e.code}`} onClick={() => setDialog({ engine: e })}>
                          <PencilIcon />
                        </Button>
                        <DeleteButton
                          label={`Delete ${e.code}`}
                          inUse={e.vehicleCount > 0 ? `Can't delete: ${e.vehicleCount} vehicle(s) have this engine.` : null}
                          onClick={() => setDeleting({ kind: "engine", id: e.id, name: e.code })}
                        />
                      </span>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <EngineDialog engine={dialog?.engine ?? null} open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)} />
      {deleteDialog}
    </div>
  );
}
