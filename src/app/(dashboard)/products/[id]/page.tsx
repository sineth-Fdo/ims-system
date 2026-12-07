import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { ProductStatusBadge, StockStatusBadge } from "@/components/shared/status-badge";
import { ProductStockPanel } from "@/components/inventory/product-stock-panel";
import { Thumbnail } from "@/components/shared/thumbnail";
import { ProductActions } from "@/components/catalog/product-actions";
import { PartNumbersPanel } from "@/components/catalog/part-numbers-panel";
import { ImagesPanel } from "@/components/catalog/images-panel";
import { FitmentPanel } from "@/components/catalog/fitment-panel";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { categoryLabel } from "@/lib/catalog/format";
import { UNITS } from "@/lib/catalog/constants";
import { formatDateTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { getProduct } from "@/services/product.service";
import { listMakes } from "@/services/vehicle.service";
import { getSetting } from "@/services/settings.service";
import { getProductStock, listMovements } from "@/services/inventory.service";
import { formatQty } from "@/lib/inventory/labels";

const TABS = ["overview", "stock", "part-numbers", "images", "vehicles"] as const;

export const metadata: Metadata = { title: "Product" };

export default async function ProductPage({ params, searchParams }: PageProps<"/products/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "products.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const product = await getProduct(user, id.data).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const archived = !!product.archivedAt;
  const canManage = can(user, "products.manage") && !archived;
  const canViewStock = can(user, "inventory.view");
  const [localization, makes, stock, movements] = await Promise.all([
    getSetting("localization"),
    canManage ? listMakes(user) : Promise.resolve([]),
    canViewStock ? getProductStock(user, product.id) : Promise.resolve(null),
    canViewStock ? listMovements(user, { page: 1, pageSize: 20, productId: product.id }) : Promise.resolve(null),
  ]);
  const requestedTab = String((await searchParams).tab ?? "");
  const tab = (TABS as readonly string[]).includes(requestedTab) && (requestedTab !== "stock" || canViewStock) ? requestedTab : "overview";
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, localization.currency);
  const unitLabel = UNITS.find((u) => u.value === product.unit)?.label ?? product.unit;

  return (
    <>
      <PageHeader
        title={product.name}
        description={[product.sku, product.brand?.name, product.manufacturerPartNumber].filter(Boolean).join(" · ")}
        actions={can(user, "products.manage") ? <ProductActions product={{ id: product.id, name: product.name, archived }} /> : undefined}
      />
      {archived && (
        <div role="status" className="mb-4 flex items-center gap-2 rounded-lg border bg-muted px-4 py-3 text-sm">
          <ArchiveIcon className="size-4" aria-hidden />
          Archived on {formatDateTime(product.archivedAt!, localization.timezone)}. Restore it to make changes.
        </div>
      )}

      <Tabs defaultValue={tab}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          {stock && <TabsTrigger value="stock">Stock</TabsTrigger>}
          <TabsTrigger value="part-numbers">Part numbers ({product.partNumbers.length})</TabsTrigger>
          <TabsTrigger value="images">Images ({product.images.length})</TabsTrigger>
          <TabsTrigger value="vehicles">Fits vehicles ({product.fitments.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <Card>
            <CardContent className="flex flex-col gap-6 md:flex-row">
              <Thumbnail path={product.images[0]?.thumbPath} alt={product.name} size={160} />
              <div className="flex-1">
                <DetailList
                  items={[
                    { label: "SKU", value: <span className="font-mono">{product.sku}</span> },
                    { label: "Status", value: <ProductStatusBadge status={product.status} archivedAt={product.archivedAt} /> },
                    ...(stock
                      ? [
                          {
                            label: "In stock",
                            value: (
                              <span className="flex items-center gap-2">
                                <span className="font-medium tabular-nums">
                                  {formatQty(stock.sellableQuantity)} {product.unit}
                                </span>
                                <StockStatusBadge status={stock.status} />
                              </span>
                            ),
                          },
                        ]
                      : []),
                    { label: "Selling price", value: `${money(product.sellingPrice)} / ${product.unit}` },
                    ...(can(user, "products.view_cost")
                      ? [{ label: "Purchase price (reference)", value: product.purchasePrice ? money(product.purchasePrice) : null }]
                      : []),
                    { label: "Brand", value: product.brand ? product.brand.name : null },
                    { label: "Category", value: product.category ? categoryLabel(product.category) : null },
                    { label: "Part number", value: product.manufacturerPartNumber && <span className="font-mono">{product.manufacturerPartNumber}</span> },
                    { label: "Unit", value: unitLabel },
                    {
                      label: "Quantities",
                      value: product.allowFractionalQty ? <Badge variant="secondary">Fractions allowed</Badge> : "Whole units only",
                    },
                    { label: "Reorder level", value: product.reorderLevel.toString() },
                    { label: "Created", value: `${formatDateTime(product.createdAt, localization.timezone)}${product.createdBy ? ` by ${product.createdBy.fullName}` : ""}` },
                    { label: "Last changed", value: formatDateTime(product.updatedAt, localization.timezone) },
                  ]}
                />
                {product.description && <p className="mt-6 whitespace-pre-line text-sm">{product.description}</p>}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {stock && movements && (
          <TabsContent value="stock">
            <ProductStockPanel
              productId={product.id}
              unit={product.unit}
              stock={stock}
              movements={movements}
              timezone={localization.timezone}
              currency={localization.currency}
              showCost={can(user, "products.view_cost")}
              actions={
                can(user, "inventory.adjust") && !archived ? (
                  <>
                    {!stock.hasMovements && (
                      <Button size="sm" asChild>
                        <Link href={`/inventory/adjustments/new?type=OPENING&productId=${product.id}`}>Enter opening stock</Link>
                      </Button>
                    )}
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/inventory/adjustments/new?type=COUNT_CORRECTION&productId=${product.id}`}>Stock count</Link>
                    </Button>
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/inventory/adjustments/new?type=DAMAGE&productId=${product.id}`}>Report damage</Link>
                    </Button>
                  </>
                ) : undefined
              }
            />
          </TabsContent>
        )}

        <TabsContent value="part-numbers">
          <PartNumbersPanel
            productId={product.id}
            canManage={canManage}
            partNumbers={product.partNumbers.map((p) => ({ id: p.id, partNumber: p.partNumber, type: p.type, source: p.source }))}
          />
        </TabsContent>

        <TabsContent value="images">
          <ImagesPanel
            productId={product.id}
            productName={product.name}
            canManage={canManage}
            images={product.images.map((i) => ({
              id: i.id,
              storagePath: i.storagePath,
              thumbPath: i.thumbPath,
              altText: i.altText,
              width: i.width,
              height: i.height,
            }))}
          />
        </TabsContent>

        <TabsContent value="vehicles">
          <FitmentPanel
            productId={product.id}
            canManage={canManage}
            makes={makes.map((m) => ({ value: m.id, label: m.name }))}
            fitments={product.fitments.map((f) => ({ id: f.id, position: f.position, notes: f.notes, vehicle: f.vehicle }))}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
