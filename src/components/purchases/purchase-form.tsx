"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Controller, useFieldArray, useWatch, type Control, type FieldPath } from "react-hook-form";
import { PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DateField, MoneyField, SelectField, TextField, TextareaField } from "@/components/forms/fields";
import { MoneyInput } from "@/components/forms/money-input";
import { useApiForm } from "@/components/forms/use-api-form";
import { ProductPicker } from "@/components/inventory/product-picker";
import { api } from "@/lib/api/client";
import { formatAmount } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { computePurchaseTotals, purchaseTotalsProblems, type PurchaseTotals } from "@/lib/purchases/totals";
import { MAX_PURCHASE_CHARGES, MAX_PURCHASE_LINES, purchaseCreateSchema, type PurchaseFormValues } from "@/lib/validations/purchases";
import type { StockLookupRow } from "@/services/inventory.service";
import type { SupplierOption } from "@/services/supplier.service";

const QTY_RE = /^\d{1,9}(\.\d{1,3})?$/;
const COST_RE = /^\d{1,10}(\.\d{1,4})?$/;
const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/;
const blankOr = (re: RegExp, v: string | null | undefined) => !v?.trim() || re.test(v.trim());

/** The totals the server will store, or null while some number on the form is incomplete. */
function previewTotals(values: Partial<PurchaseFormValues>): PurchaseTotals | null {
  const lines = values.lines ?? [];
  if (!lines.length) return null;
  if (!lines.every((l) => QTY_RE.test(l.quantity?.trim() ?? "") && COST_RE.test(l.unitCost?.trim() ?? "") && blankOr(MONEY_RE, l.discount))) return null;
  const charges = (values.charges ?? []).filter((c) => c.amount?.trim());
  if (!charges.every((c) => MONEY_RE.test(c.amount.trim()))) return null;
  if (!blankOr(MONEY_RE, values.discountAmount) || !blankOr(MONEY_RE, values.taxAmount)) return null;
  const input = {
    lines: lines.map((l) => ({ quantity: l.quantity.trim(), unitCost: l.unitCost.trim(), discount: l.discount?.trim() || null })),
    charges: charges.map((c) => ({ amount: c.amount.trim() })),
    discountAmount: values.discountAmount?.trim() || null,
    taxAmount: values.taxAmount?.trim() || null,
  };
  return purchaseTotalsProblems(input).length ? null : computePurchaseTotals(input);
}

function NumberCell<T extends PurchaseFormValues>({
  control,
  name,
  label,
  width = "w-28",
  money = false,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  width?: string;
  /** An amount: shown with commas and two decimals. */
  money?: boolean;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid || undefined} className={width}>
          {money ? (
            <MoneyInput
              name={field.name}
              ref={field.ref}
              value={field.value as string | null | undefined}
              onValueChange={field.onChange}
              onBlur={field.onBlur}
              aria-label={label}
              aria-invalid={fieldState.invalid}
              className="text-right"
            />
          ) : (
            <Input
              {...field}
              value={(field.value as string | null | undefined) ?? ""}
              inputMode="decimal"
              aria-label={label}
              aria-invalid={fieldState.invalid}
              className="text-right tabular-nums"
            />
          )}
          <FieldError errors={[fieldState.error]} />
        </Field>
      )}
    />
  );
}

export type PurchaseFormInitial = Omit<PurchaseFormValues, "idempotencyKey">;

export function PurchaseForm({
  purchaseId,
  purchaseNumber,
  initial,
  initialProducts,
  suppliers,
  currency,
}: {
  /** Set when editing a draft. */
  purchaseId?: string;
  purchaseNumber?: string;
  initial: PurchaseFormInitial;
  initialProducts: StockLookupRow[];
  suppliers: SupplierOption[];
  currency: string;
}) {
  const router = useRouter();
  const [products, setProducts] = useState(() => new Map(initialProducts.map((p) => [p.id, p])));
  // One key per form: a double click or a retry after a network error can't create two drafts.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const { form, submit } = useApiForm(purchaseCreateSchema, { ...initial, idempotencyKey });
  const lineArray = useFieldArray({ control: form.control, name: "lines" });
  const chargeArray = useFieldArray({ control: form.control, name: "charges" });
  const watched = useWatch({ control: form.control }) as Partial<PurchaseFormValues>;
  const lines = watched.lines ?? [];
  const totals = useMemo(() => previewTotals(watched), [watched]);
  const supplierId = watched.supplierId;
  const supplier = suppliers.find((s) => s.id === supplierId);

  function addProduct(p: StockLookupRow) {
    if (lineArray.fields.length >= MAX_PURCHASE_LINES) {
      toast.error(`At most ${MAX_PURCHASE_LINES} products per purchase. Save this one and start another.`);
      return;
    }
    setProducts((m) => new Map(m).set(p.id, p));
    lineArray.append({ productId: p.id, quantity: "", unitCost: p.suggestedCost ?? "", discount: "" }, { shouldFocus: true, focusName: `lines.${lineArray.fields.length}.quantity` });
  }

  const onSubmit = submit(async (values) => {
    if (purchaseId) {
      const { idempotencyKey: _k, ...body } = values;
      void _k;
      await api(`/api/purchases/${purchaseId}`, { method: "PUT", body });
      toast.success(`${purchaseNumber} saved.`);
      router.push(`/purchases/${purchaseId}`);
    } else {
      const saved = await api<{ id: string; purchaseNumber: string }>("/api/purchases", { method: "POST", body: values });
      toast.success(`${saved.purchaseNumber} saved as a draft.`);
      router.push(`/purchases/${saved.id}`);
    }
    router.refresh();
  });

  const linesError = form.formState.errors.lines;
  const linesMessage = linesError?.message ?? linesError?.root?.message;
  const supplierOptions = suppliers.map((s) => ({ value: s.id, label: `${s.name}${s.isActive ? "" : " (inactive)"}` }));

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Supplier and invoice</CardTitle>
          <CardDescription>Copy the details from the supplier&apos;s invoice or delivery note.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <SelectField
              control={form.control}
              name="supplierId"
              label="Supplier"
              options={supplierOptions}
              placeholder="Choose a supplier"
              description={supplier?.paymentTermsDays != null ? `Pays in ${supplier.paymentTermsDays} days` : undefined}
            />
            <TextField control={form.control} name="supplierInvoiceNumber" label="Supplier invoice number (optional)" placeholder="e.g. INV-20431" />
            <DateField
              control={form.control}
              name="supplierInvoiceDate"
              label="Invoice date (optional)"
              clearable
              placeholder="Pick the supplier's invoice date"
              description="Payment terms count from this date (else from the day received)."
            />
            <DateField
              control={form.control}
              name="dueDate"
              label="Due date (optional)"
              clearable
              placeholder="Use the supplier's payment terms"
              description="Leave blank to use the supplier's payment terms."
            />
            <div className="md:col-span-2">
              <TextareaField control={form.control} name="notes" label="Notes (optional)" rows={2} />
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Products</CardTitle>
          <CardDescription>The supplier&apos;s price per unit and any discount on the line, as an amount.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ProductPicker endpoint="/api/purchases/lookup" onPick={addProduct} excludeIds={new Set(lines.map((l) => l.productId))} stockOf={(p) => p.mainQuantity} />
          {lineArray.fields.length > 0 && (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="w-28">Quantity</TableHead>
                    <TableHead className="w-32">Unit price</TableHead>
                    <TableHead className="w-28">Discount</TableHead>
                    <TableHead className="text-right">Line total</TableHead>
                    <TableHead className="hidden text-right lg:table-cell">Landed / unit</TableHead>
                    <TableHead className="w-10">
                      <span className="sr-only">Remove</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lineArray.fields.map((field, index) => {
                    const product = products.get(lines[index]?.productId ?? field.productId);
                    const line = totals?.lines[index];
                    const productError = form.formState.errors.lines?.[index]?.productId?.message;
                    const name = product?.name ?? "Product";
                    return (
                      <TableRow key={field.id} className="align-top">
                        <TableCell>
                          <div className="font-medium">{name}</div>
                          {product && (
                            <div className="text-xs text-muted-foreground">
                              <span className="font-mono">{product.sku}</span> · {formatQty(product.mainQuantity)} {product.unit} in stock
                              {product.allowFractionalQty ? "" : ` · whole ${product.unit}`}
                            </div>
                          )}
                          {productError && (
                            <p className="mt-1 flex items-center gap-1 text-xs text-destructive">
                              <TriangleAlertIcon className="size-3" aria-hidden />
                              {productError}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          <NumberCell control={form.control} name={`lines.${index}.quantity`} label={`Quantity of ${name}`} />
                        </TableCell>
                        <TableCell>
                          <NumberCell control={form.control} name={`lines.${index}.unitCost`} label={`Unit price of ${name}`} width="w-32" money />
                        </TableCell>
                        <TableCell>
                          <NumberCell control={form.control} name={`lines.${index}.discount`} label={`Discount on ${name}`} money />
                        </TableCell>
                        <TableCell className="pt-4 text-right tabular-nums">{line ? formatAmount(line.lineTotal) : "—"}</TableCell>
                        <TableCell className="hidden pt-4 text-right text-muted-foreground tabular-nums lg:table-cell">{line ? formatAmount(line.landedUnitCost) : "—"}</TableCell>
                        <TableCell>
                          <Button type="button" variant="ghost" size="icon" onClick={() => lineArray.remove(index)} aria-label={`Remove ${name}`}>
                            <Trash2Icon />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          {lineArray.fields.length === 0 && <p className="text-sm text-muted-foreground">No products added yet. Search above to add them.</p>}
          {linesMessage && <p className="text-sm text-destructive">{linesMessage}</p>}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Charges, tax and discount</CardTitle>
            <CardDescription>
              Transport, handling and tax are added to the cost of the goods, shared by line value. So is a discount on the whole bill.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {chargeArray.fields.map((field, index) => (
              <div key={field.id} className="flex items-start gap-2">
                <Controller
                  control={form.control}
                  name={`charges.${index}.description`}
                  render={({ field: f, fieldState }) => (
                    <Field data-invalid={fieldState.invalid || undefined} className="flex-1">
                      <Input {...f} value={f.value ?? ""} placeholder="e.g. Transport" aria-label={`Charge ${index + 1} description`} aria-invalid={fieldState.invalid} maxLength={100} />
                      <FieldError errors={[fieldState.error]} />
                    </Field>
                  )}
                />
                <NumberCell control={form.control} name={`charges.${index}.amount`} label={`Charge ${index + 1} amount`} width="w-36" money />
                <Button type="button" variant="ghost" size="icon" onClick={() => chargeArray.remove(index)} aria-label={`Remove charge ${index + 1}`}>
                  <Trash2Icon />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={chargeArray.fields.length >= MAX_PURCHASE_CHARGES}
              onClick={() => chargeArray.append({ description: "", amount: "" }, { shouldFocus: true })}
            >
              <PlusIcon /> Add a charge
            </Button>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <MoneyField control={form.control} name="taxAmount" label="Tax on the bill (optional)" />
              <MoneyField control={form.control} name="discountAmount" label="Discount on the bill (optional)" />
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Total</CardTitle>
            <CardDescription>Worked out the same way the server will. Nothing is posted until you receive the goods.</CardDescription>
          </CardHeader>
          <CardContent>
            {totals ? (
              <dl className="space-y-2 text-sm">
                {[
                  ["Products", totals.subtotal],
                  ["Charges", totals.chargesTotal],
                  ["Tax", totals.taxAmount],
                  ["Discount on the bill", totals.discountAmount.negated()],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">{String(label)}</dt>
                    <dd className="tabular-nums">{formatAmount(value as PurchaseTotals["subtotal"])}</dd>
                  </div>
                ))}
                <div className="flex justify-between gap-4 border-t pt-2 text-base font-semibold">
                  <dt>Total ({currency})</dt>
                  <dd className="tabular-nums">{formatAmount(totals.grandTotal)}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">Enter a quantity and price for every product to see the total.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" asChild>
          <Link href={purchaseId ? `/purchases/${purchaseId}` : "/purchases"}>Cancel</Link>
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting || lineArray.fields.length === 0}>
          {form.formState.isSubmitting && <Spinner />}
          {purchaseId ? "Save draft" : "Save as draft"}
        </Button>
      </div>
    </form>
  );
}
