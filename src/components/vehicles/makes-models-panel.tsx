"use client";

import { useState } from "react";
import { PencilIcon, PlusIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/states";
import { EngineDialog, MakeDialog, ModelDialog, type EngineView, type MakeView, type ModelView } from "./vehicle-dialogs";
import { FUEL_TYPE_LABELS } from "@/lib/catalog/constants";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function MakesModelsPanel({ makes, models, canManage }: { makes: MakeView[]; models: ModelView[]; canManage: boolean }) {
  const [makeDialog, setMakeDialog] = useState<{ make: MakeView | null } | null>(null);
  const [modelDialog, setModelDialog] = useState<{ model: ModelView | null; makeId: string } | null>(null);

  return (
    <div className="space-y-4">
      {canManage && (
        <Button onClick={() => setMakeDialog({ make: null })}>
          <PlusIcon /> Add make
        </Button>
      )}
      {makes.length === 0 ? (
        <EmptyState title="No makes yet" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {makes.map((make) => {
            const makeModels = models.filter((m) => m.makeId === make.id);
            return (
              <Card key={make.id} className={make.isActive ? undefined : "opacity-70"}>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2">
                    {make.name}
                    {!make.isActive && <Badge variant="secondary">Inactive</Badge>}
                  </CardTitle>
                  {canManage && (
                    <div className="flex gap-1">
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${make.name}`} onClick={() => setMakeDialog({ make })}>
                        <PencilIcon />
                      </Button>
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
                            <Button variant="ghost" size="icon-sm" aria-label={`Edit ${model.name}`} onClick={() => setModelDialog({ model, makeId: make.id })}>
                              <PencilIcon />
                            </Button>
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
    </div>
  );
}

export function EnginesPanel({ engines, canManage }: { engines: EngineView[]; canManage: boolean }) {
  const [dialog, setDialog] = useState<{ engine: EngineView | null } | null>(null);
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
                {canManage && <TableHead className="w-12"><span className="sr-only">Edit</span></TableHead>}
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
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${e.code}`} onClick={() => setDialog({ engine: e })}>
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
      <EngineDialog engine={dialog?.engine ?? null} open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)} />
    </div>
  );
}
