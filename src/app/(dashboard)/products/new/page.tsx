import type { Metadata } from "next";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { ProductForm } from "@/components/catalog/product-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { listBrandOptions } from "@/services/brand.service";
import { listCategoryOptions } from "@/services/category.service";
import { getSetting } from "@/services/settings.service";
import { listTaxRateOptions } from "@/services/tax-rate.service";

export const metadata: Metadata = { title: "New product" };

export default async function NewProductPage() {
  const user = await requirePageUser();
  if (!can(user, "products.manage")) return <AccessDenied />;
  const [categories, brands, taxRates, inventory] = await Promise.all([
    listCategoryOptions(user),
    listBrandOptions(user),
    listTaxRateOptions(user),
    getSetting("inventory"),
  ]);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="New product" description="Opening stock is entered separately, in the inventory module." />
      <ProductForm categories={categories} brands={brands}
        taxRates={taxRates}
        defaultReorderLevel={inventory.defaultReorderLevel} showCost={can(user, "products.view_cost")} />
    </div>
  );
}
