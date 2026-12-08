import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { ProductForm } from "@/components/catalog/product-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { uuid } from "@/lib/validations/common";
import { getProduct } from "@/services/product.service";
import { listBrandOptions } from "@/services/brand.service";
import { listCategoryOptions } from "@/services/category.service";
import { getSetting } from "@/services/settings.service";
import { listTaxRateOptions } from "@/services/tax-rate.service";

export const metadata: Metadata = { title: "Edit product" };

export default async function EditProductPage({ params }: PageProps<"/products/[id]/edit">) {
  const user = await requirePageUser();
  if (!can(user, "products.manage")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const product = await getProduct(user, id.data).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  if (product.archivedAt) redirect(`/products/${product.id}`);

  const [categories, brands, taxRates, inventory] = await Promise.all([
    listCategoryOptions(user, product.categoryId),
    listBrandOptions(user, product.brandId),
    listTaxRateOptions(user, product.taxRateId),
    getSetting("inventory"),
  ]);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={`Edit ${product.name}`} description={product.sku} />
      <ProductForm
        product={{
          id: product.id,
          sku: product.sku,
          name: product.name,
          description: product.description,
          categoryId: product.categoryId,
          brandId: product.brandId,
          manufacturerPartNumber: product.manufacturerPartNumber,
          unit: product.unit,
          allowFractionalQty: product.allowFractionalQty,
          sellingPrice: product.sellingPrice.toFixed(2),
          purchasePrice: product.purchasePrice?.toFixed(2) ?? null,
          reorderLevel: product.reorderLevel.toString(),
          status: product.status,
          taxRateId: product.taxRateId,
        }}
        categories={categories}
        brands={brands}
        taxRates={taxRates}
        defaultReorderLevel={inventory.defaultReorderLevel}
        showCost={can(user, "products.view_cost")}
      />
    </div>
  );
}
