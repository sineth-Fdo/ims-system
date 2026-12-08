import type { Metadata } from "next";
import { CarIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { ActiveBadge } from "@/components/shared/status-badge";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { AddVehicleButton, VehicleRowActions } from "@/components/vehicles/vehicle-dialogs";
import { EnginesPanel, MakesModelsPanel } from "@/components/vehicles/makes-models-panel";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { FUEL_TYPE_LABELS, TRANSMISSION_LABELS } from "@/lib/catalog/constants";
import { yearRange } from "@/lib/catalog/format";
import { vehicleListQuery } from "@/lib/validations/vehicles";
import { listEngines, listMakes, listModels, listVehicles } from "@/services/vehicle.service";

export const metadata: Metadata = { title: "Vehicles" };

const TABS = ["vehicles", "makes", "engines"] as const;

export default async function VehiclesPage({ searchParams }: PageProps<"/vehicles">) {
  const user = await requirePageUser();
  if (!can(user, "products.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = vehicleListQuery.safeParse(params);
  const query = parsed.success ? parsed.data : vehicleListQuery.parse({});
  const tab = TABS.find((t) => t === params.tab) ?? "vehicles";

  const [vehicles, makes, models, engines] = await Promise.all([
    listVehicles(user, query),
    listMakes(user, { includeInactive: true }),
    listModels(user, { includeInactive: true }),
    listEngines(user),
  ]);
  keepPageInRange("/vehicles", params, vehicles);
  const canManage = can(user, "products.manage");
  const lookups = {
    makes,
    models: models.map((m) => ({ id: m.id, name: m.name, isActive: m.isActive, makeId: m.makeId, vehicleCount: m.vehicleCount })),
    engines,
  };
  const modelFilter = query.makeId ? models.filter((m) => m.makeId === query.makeId) : [];

  return (
    <>
      <PageHeader
        title="Vehicles"
        description="The vehicles your parts fit: make, model, years, chassis code and engine."
        actions={canManage ? <AddVehicleButton {...lookups} /> : undefined}
      />
      {/* Keyed so a link to another tab (e.g. "Manage makes" in the vehicle form) switches to it. */}
      <Tabs key={tab} defaultValue={tab}>
        <TabsList>
          <TabsTrigger value="vehicles">Vehicles ({vehicles.total})</TabsTrigger>
          <TabsTrigger value="makes">Makes & models</TabsTrigger>
          <TabsTrigger value="engines">Engines ({engines.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="vehicles">
          <Toolbar>
            <SearchInput placeholder="Model, chassis code, engine or year…" />
            <FilterSelect param="makeId" label="Make" allLabel="All makes" clears={["modelId"]} options={makes.map((m) => ({ value: m.id, label: m.name }))} />
            {modelFilter.length > 0 && (
              <FilterSelect param="modelId" label="Model" allLabel="All models" options={modelFilter.map((m) => ({ value: m.id, label: m.name }))} />
            )}
            <FilterSelect
              param="status"
              label="Status"
              allLabel="Any status"
              options={[
                { value: "active", label: "Active" },
                { value: "inactive", label: "Inactive" },
              ]}
            />
          </Toolbar>
          {vehicles.rows.length === 0 ? (
            <EmptyState
              icon={CarIcon}
              title="No vehicles found"
              description={canManage ? "Add a model under “Makes & models”, then add its vehicles here." : undefined}
            />
          ) : (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Vehicle</TableHead>
                    <TableHead>Years</TableHead>
                    <TableHead className="hidden md:table-cell">Chassis</TableHead>
                    <TableHead className="hidden md:table-cell">Engine</TableHead>
                    <TableHead className="hidden lg:table-cell">Fuel / gearbox</TableHead>
                    <TableHead className="text-right">Parts</TableHead>
                    <TableHead>Status</TableHead>
                    {canManage && <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vehicles.rows.map((v) => (
                    <TableRow key={v.id} className={v.isActive ? undefined : "text-muted-foreground"}>
                      <TableCell>
                        <div className="font-medium">
                          {v.model.make.name} {v.model.name}
                        </div>
                        {v.generation && <div className="text-xs text-muted-foreground">{v.generation}</div>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{yearRange(v.yearFrom, v.yearTo)}</TableCell>
                      <TableCell className="hidden font-mono md:table-cell">{v.chassisCode ?? "—"}</TableCell>
                      <TableCell className="hidden font-mono md:table-cell">{v.engine?.code ?? "—"}</TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {[v.fuelType && FUEL_TYPE_LABELS[v.fuelType], v.transmission && TRANSMISSION_LABELS[v.transmission]].filter(Boolean).join(" / ") || "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{v.fitmentCount}</TableCell>
                      <TableCell>
                        <ActiveBadge active={v.isActive} />
                      </TableCell>
                      {canManage && (
                        <TableCell>
                          <VehicleRowActions vehicle={v} {...lookups} />
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <TablePagination basePath="/vehicles" params={params} page={vehicles.page} pageSize={vehicles.pageSize} total={vehicles.total} />
        </TabsContent>

        <TabsContent value="makes">
          <MakesModelsPanel makes={makes} models={lookups.models} canManage={canManage} />
        </TabsContent>

        <TabsContent value="engines">
          <EnginesPanel engines={engines} canManage={canManage} />
        </TabsContent>
      </Tabs>
    </>
  );
}
