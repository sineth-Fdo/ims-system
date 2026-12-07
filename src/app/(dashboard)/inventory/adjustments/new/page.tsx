import type { Metadata } from "next";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { AdjustmentForm } from "@/components/inventory/adjustment-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { ADJUSTMENT_TYPES, type AdjustmentType } from "@/lib/validations/inventory";
import { uuid } from "@/lib/validations/common";
import { getStockLocations, lookupStockProducts } from "@/services/inventory.service";

export const metadata: Metadata = { title: "New stock adjustment" };

/** ?type=DAMAGE&productId=… pre-selects the type and product (links from the product page). */
export default async function NewAdjustmentPage({ searchParams }: PageProps<"/inventory/adjustments/new">) {
  const user = await requirePageUser();
  if (!can(user, "inventory.adjust")) return <AccessDenied message="You need the 'adjust stock' permission to post adjustments." />;

  const params = await searchParams;
  const type = (ADJUSTMENT_TYPES as readonly string[]).includes(String(params.type)) ? (params.type as AdjustmentType) : "COUNT_CORRECTION";
  const productId = uuid.safeParse(params.productId);
  const [locations, initialProducts] = await Promise.all([
    getStockLocations(),
    productId.success ? lookupStockProducts(user, { ids: [productId.data] }) : Promise.resolve([]),
  ]);

  return (
    <>
      <PageHeader title="New stock adjustment" description="Changes are posted immediately and recorded in each product's stock history." />
      <AdjustmentForm
        initialType={type}
        initialProducts={initialProducts}
        canSetCost={can(user, "products.view_cost")}
        locationNames={{ sellable: locations.main.name, damaged: locations.damaged.name }}
      />
    </>
  );
}
