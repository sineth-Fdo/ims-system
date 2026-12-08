"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Controller, useFieldArray, useWatch } from "react-hook-form";
import { Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/forms/money-input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { dec } from "@/lib/money";
import { ADJUSTMENT_TYPE_INFO, ADJUSTMENT_TYPE_OPTIONS, formatChange, formatQty } from "@/lib/inventory/labels";
import { adjustmentInputSchema, MAX_ADJUSTMENT_LINES, type AdjustmentFormValues, type AdjustmentType } from "@/lib/validations/inventory";
import type { StockLookupRow } from "@/services/inventory.service";
import { ProductPicker } from "./product-picker";

const QTY_RE = /^\d{1,9}(\.\d{1,3})?$/;

/** What the line will do, computed from the stock shown when the product was added (the server re-checks under lock). */
function preview(type: AdjustmentType, current: string, entered: string): { text: string; problem?: string } | null {
  if (!QTY_RE.test(entered)) return null;
  const now = dec(current);
  const value = dec(entered);
  const direction = ADJUSTMENT_TYPE_INFO[type].direction;
  if (direction === "count") {
    const diff = value.minus(now);
    return { text: diff.isZero() ? "No change" : `${formatChange(diff)} → ${formatQty(value)}` };
  }
  if (direction === "in") return { text: `→ ${formatQty(now.plus(value))}` };
  const after = now.minus(value);
  return after.isNegative() ? { text: `→ ${formatQty(after)}`, problem: `Only ${formatQty(now)} in stock` } : { text: `→ ${formatQty(after)}` };
}

export function AdjustmentForm({
  initialType,
  initialProducts,
  canSetCost,
  locationNames,
}: {
  initialType: AdjustmentType;
  initialProducts: StockLookupRow[];
  canSetCost: boolean;
  locationNames: { sellable: string; damaged: string };
}) {
  const router = useRouter();
  const [products, setProducts] = useState(() => new Map(initialProducts.map((p) => [p.id, p])));
  // One key per form: a double click or a retry after a network error can't post twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const defaults: AdjustmentFormValues = {
    type: initialType,
    reason: "",
    notes: "",
    idempotencyKey,
    lines: initialProducts.map((p) => ({ productId: p.id, quantity: "", unitCost: canSetCost ? (p.suggestedCost ?? "") : "", reason: "" })),
  };
  const { form, submit } = useApiForm(adjustmentInputSchema, defaults);
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const type = (useWatch({ control: form.control, name: "type" }) ?? initialType) as AdjustmentType;
  const lines = useWatch({ control: form.control, name: "lines" }) ?? [];
  const info = ADJUSTMENT_TYPE_INFO[type];
  const fromDamaged = info.from === "damaged";
  const stockOf = (p: StockLookupRow) => (fromDamaged ? p.damagedQuantity : p.mainQuantity);
  const showCostInput = canSetCost && (type === "OPENING" || type === "FOUND");
  const locationLabel = type === "DAMAGE" ? `${locationNames.sellable} → ${locationNames.damaged}` : fromDamaged ? locationNames.damaged : locationNames.sellable;

  function addProduct(p: StockLookupRow) {
    if (fields.length >= MAX_ADJUSTMENT_LINES) {
      toast.error(`At most ${MAX_ADJUSTMENT_LINES} products per adjustment. Post this one and start another.`);
      return;
    }
    setProducts((m) => new Map(m).set(p.id, p));
    append({ productId: p.id, quantity: "", unitCost: canSetCost ? (p.suggestedCost ?? "") : "", reason: "" }, { shouldFocus: true, focusName: `lines.${fields.length}.quantity` });
  }

  const onSubmit = submit(async (values) => {
    const posted = await api<{ id: string; adjustmentNumber: string }>("/api/inventory/adjustments", { method: "POST", body: values });
    toast.success(`${posted.adjustmentNumber} posted.`);
    router.push(`/inventory/adjustments/${posted.id}`);
    router.refresh();
  });

  const linesError = form.formState.errors.lines;
  const linesMessage = linesError?.message ?? linesError?.root?.message;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
          <CardDescription>{info.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <SelectField control={form.control} name="type" label="Type" options={ADJUSTMENT_TYPE_OPTIONS} description={`Location: ${locationLabel}`} />
            <TextField control={form.control} name="reason" label="Reason" placeholder={type === "COUNT_CORRECTION" ? "e.g. Monthly shelf count" : "e.g. Dropped while unpacking"} />
            <div className="md:col-span-2">
              <TextareaField control={form.control} name="notes" label="Notes (optional)" rows={2} />
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Products</CardTitle>
          <CardDescription>
            {type === "COUNT_CORRECTION"
              ? "Enter the quantity you counted on the shelf. Only differences are posted."
              : `Stock shown is at ${fromDamaged ? locationNames.damaged.toLowerCase() : locationNames.sellable.toLowerCase()}.`}
            {canSetCost && !showCostInput && " Stock going out leaves at its average cost."}
            {!canSetCost && (type === "OPENING" || type === "FOUND") && " The cost is taken from the product's average or purchase price."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ProductPicker onPick={addProduct} excludeIds={new Set(lines.map((l) => l.productId))} stockOf={stockOf} />

          {fields.length > 0 && (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">In stock</TableHead>
                    <TableHead className="w-32">{info.quantityLabel}</TableHead>
                    {showCostInput && <TableHead className="w-36">Cost per unit</TableHead>}
                    <TableHead className="hidden text-right sm:table-cell">After</TableHead>
                    <TableHead className="hidden lg:table-cell">Note (optional)</TableHead>
                    <TableHead className="w-10"><span className="sr-only">Remove</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fields.map((field, index) => {
                    const product = products.get(lines[index]?.productId ?? field.productId);
                    if (!product) return null;
                    const current = stockOf(product);
                    const result = preview(type, current, lines[index]?.quantity ?? "");
                    const openingBlocked = type === "OPENING" && product.hasMovements;
                    const productError = form.formState.errors.lines?.[index]?.productId?.message;
                    return (
                      <TableRow key={field.id} className="align-top">
                        <TableCell>
                          <div className="font-medium">{product.name}</div>
                          <div className="text-xs text-muted-foreground">
                            <span className="font-mono">{product.sku}</span>
                            {product.allowFractionalQty ? " · fractions allowed" : ` · whole ${product.unit}`}
                          </div>
                          {(openingBlocked || productError) && (
                            <p className="mt-1 flex items-center gap-1 text-xs text-destructive">
                              <TriangleAlertIcon className="size-3" aria-hidden />
                              {productError ?? "Already has stock history: use a stock count instead."}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatQty(current)} <span className="text-xs text-muted-foreground">{product.unit}</span>
                        </TableCell>
                        <TableCell>
                          <Controller
                            control={form.control}
                            name={`lines.${index}.quantity`}
                            render={({ field: f, fieldState }) => (
                              <Field data-invalid={fieldState.invalid || undefined}>
                                <Input
                                  {...f}
                                  value={f.value ?? ""}
                                  inputMode="decimal"
                                  aria-label={`${info.quantityLabel} for ${product.name}`}
                                  aria-invalid={fieldState.invalid}
                                  className="text-right tabular-nums"
                                />
                                <FieldError errors={[fieldState.error]} />
                              </Field>
                            )}
                          />
                        </TableCell>
                        {showCostInput && (
                          <TableCell>
                            <Controller
                              control={form.control}
                              name={`lines.${index}.unitCost`}
                              render={({ field: f, fieldState }) => (
                                <Field data-invalid={fieldState.invalid || undefined}>
                                  <MoneyInput
                                    name={f.name}
                                    ref={f.ref}
                                    value={f.value}
                                    onValueChange={f.onChange}
                                    onBlur={f.onBlur}
                                    aria-label={`Cost per unit for ${product.name}`}
                                    aria-invalid={fieldState.invalid}
                                    className="text-right"
                                  />
                                  <FieldError errors={[fieldState.error]} />
                                </Field>
                              )}
                            />
                          </TableCell>
                        )}
                        <TableCell className="hidden text-right text-sm tabular-nums sm:table-cell">
                          {result && <span className={result.problem ? "text-destructive" : "text-muted-foreground"}>{result.text}</span>}
                          {result?.problem && <div className="text-xs text-destructive">{result.problem}</div>}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell">
                          <Controller
                            control={form.control}
                            name={`lines.${index}.reason`}
                            render={({ field: f }) => <Input {...f} value={f.value ?? ""} aria-label={`Note for ${product.name}`} maxLength={200} />}
                          />
                        </TableCell>
                        <TableCell>
                          <Button type="button" variant="ghost" size="icon" onClick={() => remove(index)} aria-label={`Remove ${product.name}`}>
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
          {fields.length === 0 && <p className="text-sm text-muted-foreground">No products added yet. Search above to add them.</p>}
          {linesMessage && <p className="text-sm text-destructive">{linesMessage}</p>}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" asChild>
          <Link href="/inventory/adjustments">Cancel</Link>
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting || fields.length === 0}>
          {form.formState.isSubmitting && <Spinner />}
          Post adjustment
        </Button>
      </div>
      <p className="text-right text-xs text-muted-foreground">Posted adjustments can&apos;t be edited or deleted. A mistake is fixed by posting another adjustment.</p>
    </form>
  );
}
