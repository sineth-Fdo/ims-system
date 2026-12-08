"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { MoneyField, SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, ApiError } from "@/lib/api/client";
import { NONE, UNITS } from "@/lib/catalog/constants";
import { productInputSchema, type ProductFormValues, type ProductInput } from "@/lib/validations/catalog";

type Option = { value: string; label: string };
type Match = { id: string; sku: string; name: string; brand: string | null };

export type EditableProduct = {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  categoryId: string | null;
  brandId: string | null;
  manufacturerPartNumber: string | null;
  unit: string;
  allowFractionalQty: boolean;
  sellingPrice: string;
  purchasePrice: string | null;
  reorderLevel: string;
  status: "ACTIVE" | "INACTIVE";
  taxRateId: string | null;
};

export type TaxRateChoices = { enabled: boolean; defaultLabel: string; options: Option[] };

/**
 * Create and edit form. Prices are typed as text and sent as strings, so they never pass
 * through floating point. The server recalculates nothing from client values except what it validates.
 */
export function ProductForm({
  product,
  categories,
  brands,
  taxRates,
  defaultReorderLevel,
  showCost,
}: {
  product?: EditableProduct;
  categories: Option[];
  brands: Option[];
  taxRates: TaxRateChoices;
  defaultReorderLevel: number;
  showCost: boolean;
}) {
  const router = useRouter();
  const defaults: ProductFormValues = {
    sku: product?.sku ?? "",
    name: product?.name ?? "",
    description: product?.description ?? "",
    categoryId: product?.categoryId ?? NONE,
    brandId: product?.brandId ?? NONE,
    manufacturerPartNumber: product?.manufacturerPartNumber ?? "",
    unit: product?.unit ?? "pcs",
    allowFractionalQty: product?.allowFractionalQty ?? false,
    sellingPrice: product?.sellingPrice ?? "",
    purchasePrice: product?.purchasePrice ?? "",
    reorderLevel: product?.reorderLevel ?? String(defaultReorderLevel),
    status: product?.status ?? "ACTIVE",
    taxRateId: product?.taxRateId ?? NONE,
    confirmDuplicatePartNumber: false,
  };
  const { form, submit } = useApiForm(productInputSchema, defaults);
  const [pending, setPending] = useState<{ values: ProductInput; matches: Match[] } | null>(null);

  async function save(values: ProductInput) {
    const saved = await api<{ id: string; sku: string }>(product ? `/api/products/${product.id}` : "/api/products", {
      method: product ? "PATCH" : "POST",
      body: values,
    });
    toast.success(product ? "Product saved." : `Product ${saved.sku} created.`);
    router.push(`/products/${saved.id}`);
    router.refresh();
  }

  const onSubmit = submit(async (values) => {
    try {
      await save(values);
    } catch (error) {
      // Same part number on another brand: ask before saving (normal for genuine vs aftermarket parts).
      if (error instanceof ApiError && error.code === "PART_NUMBER_EXISTS") {
        setPending({ values, matches: (error.details?.matches as Match[]) ?? [] });
        return;
      }
      throw error;
    }
  });

  const unitOptions = UNITS.map((u) => ({ value: u.value, label: u.label }));
  const cancelHref = product ? `/products/${product.id}` : "/products";

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <fieldset disabled={form.formState.isSubmitting} className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Product</CardTitle>
            <CardDescription>What the part is and how you identify it.</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <TextField control={form.control} name="name" label="Name" autoFocus={!product} placeholder="e.g. Oil filter" />
              </div>
              <TextField
                control={form.control}
                name="sku"
                label="SKU (your code)"
                placeholder={product ? undefined : "Leave blank to generate"}
                description={product ? "Clearing it keeps the current SKU." : "Letters, digits and . _ / -"}
              />
              <TextField
                control={form.control}
                name="manufacturerPartNumber"
                label="Part number (optional)"
                placeholder="As printed on the part, e.g. 90915-YZZE1"
              />
              <SelectField control={form.control} name="brandId" label="Brand" options={[{ value: NONE, label: "No brand" }, ...brands]} />
              <SelectField control={form.control} name="categoryId" label="Category" options={[{ value: NONE, label: "No category" }, ...categories]} />
              <div className="md:col-span-2">
                <TextareaField control={form.control} name="description" label="Description (optional)" rows={3} />
              </div>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Selling</CardTitle>
            <CardDescription>Price and unit used at the counter. Stock levels are managed separately and never change here.</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 md:grid-cols-2">
              <MoneyField control={form.control} name="sellingPrice" label="Selling price" />
              {showCost && (
                <MoneyField
                  control={form.control}
                  name="purchasePrice"
                  label="Purchase price (optional)"
                  description="For reference only. Profit uses the average cost of received stock."
                />
              )}
              <SelectField control={form.control} name="unit" label="Unit" options={unitOptions} />
              <TextField
                control={form.control}
                name="reorderLevel"
                label="Reorder level"
                inputMode="decimal"
                description="The product shows as low stock at or below this quantity."
              />
              <SwitchField
                control={form.control}
                name="allowFractionalQty"
                label="Sell in fractions"
                description="For example 2.5 L of oil or 1.5 m of hose. Off = whole units only."
              />
              <SelectField
                control={form.control}
                name="taxRateId"
                label="Tax rate"
                options={[{ value: NONE, label: taxRates.defaultLabel }, ...taxRates.options]}
                description={
                  taxRates.enabled
                    ? "Charged at the till. Leave on the default unless this product is taxed differently."
                    : "Tax is switched off in Settings, so no tax is charged yet."
                }
              />
              <SelectField
                control={form.control}
                name="status"
                label="Status"
                options={[
                  { value: "ACTIVE", label: "Active" },
                  { value: "INACTIVE", label: "Inactive (can't be sold or purchased)" },
                ]}
              />
            </FieldGroup>
          </CardContent>
        </Card>
      </fieldset>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" asChild>
          <Link href={cancelHref}>Cancel</Link>
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner />}
          {product ? "Save changes" : "Create product"}
        </Button>
      </div>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(o) => !o && setPending(null)}
        title="This part number is already used"
        description={
          <span className="block space-y-2">
            <span className="block">These products have the same part number:</span>
            <span className="block">
              {pending?.matches.map((m) => (
                <span key={m.id} className="block font-medium text-foreground">
                  {m.sku} · {m.name}
                  {m.brand ? ` (${m.brand})` : " (no brand)"}
                </span>
              ))}
            </span>
            <span className="block">That is normal for a genuine part and its aftermarket equivalent. Save anyway?</span>
          </span>
        }
        confirmLabel="Save anyway"
        onConfirm={async () => {
          if (!pending) return;
          try {
            await save({ ...pending.values, confirmDuplicatePartNumber: true });
          } catch (error) {
            toast.error(error instanceof ApiError ? error.message : "Could not save the product.");
            throw error;
          }
        }}
      />
    </form>
  );
}
