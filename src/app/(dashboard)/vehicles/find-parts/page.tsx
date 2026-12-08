import type { Metadata } from "next";
import Link from "next/link";
import { CarIcon, PackageSearchIcon } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { ProductStatusBadge } from "@/components/shared/status-badge";
import { Thumbnail } from "@/components/shared/thumbnail";
import { FilterSelect, SearchInput, Toolbar } from "@/components/data-table/toolbar";
import { TablePagination } from "@/components/data-table/table-pagination";
import { keepPageInRange } from "@/lib/pagination";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { FITMENT_POSITION_LABELS } from "@/lib/catalog/constants";
import { categoryLabel, vehicleLabel } from "@/lib/catalog/format";
import { localYear } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { findPartsQuery } from "@/lib/validations/vehicles";
import { findPartsForVehicle } from "@/services/fitment.service";
import { getStockByProduct } from "@/services/inventory.service";
import { formatQty } from "@/lib/inventory/labels";
import { listMakes, listModels, listVehiclesForModel } from "@/services/vehicle.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Find parts by vehicle" };

export default async function FindPartsPage({ searchParams }: PageProps<"/vehicles/find-parts">) {
  const user = await requirePageUser();
  if (!can(user, "products.view")) return <AccessDenied />;
  const params = await searchParams;
  const parsed = findPartsQuery.safeParse(params);
  const makeId = typeof params.makeId === "string" ? params.makeId : undefined;

  const [makes, models, localization] = await Promise.all([
    listMakes(user),
    makeId ? listModels(user, { makeId }) : Promise.resolve([]),
    getSetting("localization"),
  ]);
  const query = parsed.success && models.some((m) => m.id === parsed.data.modelId) ? parsed.data : null;
  const [modelVehicles, result] = query
    ? await Promise.all([listVehiclesForModel(user, query.modelId), findPartsForVehicle(user, query)])
    : [[], null];
  if (result) keepPageInRange("/vehicles/find-parts", params, result);
  // Counter staff need to know at once whether the part is on the shelf.
  const stock = result && can(user, "inventory.view") ? await getStockByProduct(result.rows.map((r) => r.id)) : null;

  // Year choices: every year any variant of this model covers, newest first.
  const thisYear = localYear(new Date(), localization.timezone);
  const years = new Set<number>();
  for (const v of modelVehicles) for (let y = v.yearFrom; y <= (v.yearTo ?? thisYear); y++) years.add(y);
  const engines = new Map(modelVehicles.filter((v) => v.engine).map((v) => [v.engine!.id, v.engine!.code]));
  const variants = modelVehicles.filter(
    (v) => (!query?.year || (v.yearFrom <= query.year && (v.yearTo ?? 9999) >= query.year)) && (!query?.engineId || v.engineId === query.engineId),
  );

  return (
    <>
      <PageHeader title="Find parts by vehicle" description="Pick the customer's vehicle to list every part that fits it." />
      <Toolbar>
        <FilterSelect
          param="makeId"
          label="Make"
          allLabel="Select make…"
          clears={["modelId", "year", "engineId", "vehicleId"]}
          options={makes.map((m) => ({ value: m.id, label: m.name }))}
        />
        {makeId && (
          <FilterSelect
            param="modelId"
            label="Model"
            allLabel={models.length ? "Select model…" : "No models yet"}
            clears={["year", "engineId", "vehicleId"]}
            options={models.map((m) => ({ value: m.id, label: m.name }))}
          />
        )}
        {query && (
          <>
            <FilterSelect
              param="year"
              label="Year"
              allLabel="Any year"
              clears={["vehicleId"]}
              options={[...years].sort((a, b) => b - a).map((y) => ({ value: String(y), label: String(y) }))}
            />
            {engines.size > 0 && (
              <FilterSelect
                param="engineId"
                label="Engine"
                allLabel="Any engine"
                clears={["vehicleId"]}
                options={[...engines].map(([id, code]) => ({ value: id, label: code }))}
              />
            )}
            {variants.length > 1 && (
              <FilterSelect
                param="vehicleId"
                label="Exact vehicle"
                allLabel="Any version"
                options={variants.map((v) => ({ value: v.id, label: vehicleLabel(v) }))}
              />
            )}
            <SearchInput placeholder="Narrow by part name or number…" />
          </>
        )}
      </Toolbar>

      {!query || !result ? (
        <EmptyState icon={CarIcon} title="Choose a make and model" description="Then narrow it down by year, engine or exact version." />
      ) : result.rows.length === 0 ? (
        <EmptyState
          icon={PackageSearchIcon}
          title="No parts listed for this vehicle"
          description={
            result.vehicles.length === 0
              ? "No vehicle versions match these choices. Try “Any year” or “Any engine”."
              : "Parts appear here once they are linked to the vehicle on the product's “Fits vehicles” tab."
          }
        />
      ) : (
        <>
          <p className="mb-2 text-sm text-muted-foreground">
            {result.total} part(s) fit {result.vehicles.length === 1 ? vehicleLabel(result.vehicles[0]) : `${result.vehicles.length} matching versions`}.
          </p>
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-14"><span className="sr-only">Image</span></TableHead>
                  <TableHead>Part</TableHead>
                  <TableHead className="hidden md:table-cell">Category</TableHead>
                  <TableHead className="hidden lg:table-cell">Position</TableHead>
                  <TableHead className="text-right">Price</TableHead>
                  {stock && <TableHead className="text-right">In stock</TableHead>}
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.rows.map((p) => {
                  const positions = [...new Set(p.fitments.map((f) => FITMENT_POSITION_LABELS[f.position]))];
                  const notes = [...new Set(p.fitments.map((f) => f.notes).filter(Boolean))];
                  return (
                    <TableRow key={p.id} className="relative">
                      <TableCell>
                        <Thumbnail path={p.images[0]?.thumbPath} alt={p.name} />
                      </TableCell>
                      <TableCell>
                        <Link href={`/products/${p.id}`} className="font-medium after:absolute after:inset-0 hover:underline">
                          {p.name}
                        </Link>
                        <div className="text-xs text-muted-foreground">
                          {[p.sku, p.brand?.name, p.manufacturerPartNumber].filter(Boolean).join(" · ")}
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">{p.category ? categoryLabel(p.category) : "—"}</TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {positions.join(", ")}
                        {notes.length > 0 && <div className="text-xs text-muted-foreground">{notes.join("; ")}</div>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatAmount(p.sellingPrice)}</TableCell>
                      {stock && (
                        <TableCell className={`text-right tabular-nums ${stock.get(p.id)?.main === "0" ? "text-destructive" : "font-medium"}`}>
                          {stock.get(p.id)?.main === "0" ? "Out" : formatQty(stock.get(p.id)?.main ?? "0")}
                        </TableCell>
                      )}
                      <TableCell>
                        <ProductStatusBadge status={p.status} archivedAt={null} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <TablePagination basePath="/vehicles/find-parts" params={params} page={result.page} pageSize={result.pageSize} total={result.total} />
        </>
      )}
    </>
  );
}
