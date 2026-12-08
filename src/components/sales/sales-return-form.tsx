"use client";

import { useLayoutEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, errorMessage } from "@/lib/api/client";
import { dec, formatAmount, minDecimal, roundMoney, type Decimal } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { RETURN_CONDITION_INFO } from "@/lib/sales/labels";
import type { ReturnableSale } from "@/services/sales-return.service";

const QTY_RE = /^\d{1,9}(\.\d{1,3})?$/;
type Line = ReturnableSale["lines"][number];
type Condition = "SELLABLE" | "DAMAGED";

/** What a line gives back: same rule as the server (what the customer paid per unit; the last units take what is left). */
function lineValue(line: Line, qty: string): Decimal | null {
  const t = qty.trim();
  if (!QTY_RE.test(t)) return null;
  const q = dec(t);
  if (q.lte(0) || q.gt(dec(line.remaining))) return null;
  if (q.eq(dec(line.remaining))) return dec(line.valueLeft);
  return minDecimal(roundMoney(q.times(dec(line.lineTotal)).div(dec(line.sold))), dec(line.valueLeft));
}

export function SalesReturnForm({
  sale,
  paymentMethods,
  locationNames,
  currency,
}: {
  sale: ReturnableSale;
  paymentMethods: { id: string; name: string }[];
  locationNames: { SELLABLE: string; DAMAGED: string };
  currency: string;
}) {
  const router = useRouter();
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [conditions, setConditions] = useState<Record<string, Condition>>({});
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [refundMethodId, setRefundMethodId] = useState(
    sale.usualRefundMethodId && paymentMethods.some((m) => m.id === sale.usualRefundMethodId) ? sale.usualRefundMethodId : (paymentMethods[0]?.id ?? ""),
  );
  const [refundReference, setRefundReference] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  // The page stays alive in the background after leaving it: start clean next time.
  useLayoutEffect(
    () => () => {
      setQuantities({});
      setReason("");
      setNotes("");
      setErrors({});
      setIdempotencyKey(crypto.randomUUID());
    },
    [],
  );

  const open = sale.lines.filter((l) => dec(l.remaining).gt(0));
  const values = open.map((line) => ({ line, value: quantities[line.saleItemId]?.trim() ? lineValue(line, quantities[line.saleItemId]) : null }));
  const total = values.reduce((s, v) => (v.value ? s.plus(v.value) : s), dec(0));
  const due = dec(sale.due);
  const refund = total.minus(minDecimal(total, due.gt(0) ? due : dec(0)));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const problems: Record<string, string> = {};
    const sent: Line[] = [];
    for (const line of open) {
      const q = quantities[line.saleItemId]?.trim();
      if (!q) continue;
      if (!QTY_RE.test(q)) problems[line.saleItemId] = "Enter a number";
      else if (dec(q).lte(0)) continue;
      else if (dec(q).gt(dec(line.remaining))) problems[line.saleItemId] = `At most ${formatQty(line.remaining)}`;
      else if (!line.allowFractionalQty && !dec(q).isInteger()) problems[line.saleItemId] = `Whole ${line.unit} only`;
      else if (line.archived) problems[line.saleItemId] = "This product is archived: restore it first";
      else sent.push(line);
    }
    if (!reason.trim()) problems.reason = "Enter a reason";
    if (!Object.keys(problems).length && !sent.length) problems.lines = "Enter a quantity for at least one product.";
    if (refund.gt(0) && !refundMethodId) problems.refund = "Choose how the money goes back";
    setErrors(problems);
    if (Object.keys(problems).length) return;

    setPending(true);
    try {
      const body = {
        saleId: sale.id,
        reason: reason.trim(),
        notes: notes.trim() || null,
        idempotencyKey,
        lines: sent.map((l) => ({ saleItemId: l.saleItemId, quantity: quantities[l.saleItemId].trim(), condition: conditions[l.saleItemId] ?? "SELLABLE" })),
        refund: refund.gt(0) ? { paymentMethodId: refundMethodId, reference: refundReference.trim() || null } : null,
      };
      const saved = await api<{ id: string; returnNumber: string; refundAmount: string }>("/api/sales/returns", { method: "POST", body });
      toast.success(
        dec(saved.refundAmount).gt(0)
          ? `${saved.returnNumber} posted. Give the customer back ${currency} ${formatAmount(saved.refundAmount)}.`
          : `${saved.returnNumber} posted. The stock is back.`,
      );
      router.push(`/sales/returns/${saved.id}`);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        const lineErrors: Record<string, string> = {};
        for (const [field, messages] of Object.entries(err.fieldErrors)) {
          const m = /^lines\.(\d+)\./.exec(field);
          if (m && sent[Number(m[1])]) lineErrors[sent[Number(m[1])].saleItemId] = messages[0];
          else if (field.startsWith("refund")) lineErrors.refund = messages[0];
        }
        if (Object.keys(lineErrors).length) {
          setErrors(lineErrors);
          return;
        }
      }
      toast.error(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Goods coming back</CardTitle>
          <CardDescription>
            Each item is refunded at what the customer paid for it on {sale.invoiceNumber} (discounts and tax included), not today&apos;s price.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">Can return</TableHead>
                  <TableHead className="w-28">Return</TableHead>
                  <TableHead className="w-48">Condition</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {values.map(({ line, value }) => (
                  <TableRow key={line.saleItemId} className="align-top">
                    <TableCell>
                      <div className="font-medium">{line.productName}</div>
                      <div className="font-mono text-xs text-muted-foreground">{line.sku}</div>
                      <div className="text-xs text-muted-foreground">
                        Sold {formatQty(line.sold)} at {formatAmount(line.unitPrice)}
                        {dec(line.returned).gt(0) && ` · ${formatQty(line.returned)} already returned`}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatQty(line.remaining)} <span className="text-xs text-muted-foreground">{line.unit}</span>
                    </TableCell>
                    <TableCell>
                      <Field data-invalid={errors[line.saleItemId] ? true : undefined}>
                        <Input
                          inputMode="decimal"
                          aria-label={`Quantity of ${line.productName} to return`}
                          aria-invalid={!!errors[line.saleItemId]}
                          className="text-right tabular-nums"
                          value={quantities[line.saleItemId] ?? ""}
                          onChange={(e) => setQuantities((q) => ({ ...q, [line.saleItemId]: e.target.value }))}
                        />
                        <FieldError errors={errors[line.saleItemId] ? [{ message: errors[line.saleItemId] }] : []} />
                      </Field>
                    </TableCell>
                    <TableCell>
                      <Select value={conditions[line.saleItemId] ?? "SELLABLE"} onValueChange={(v) => setConditions((c) => ({ ...c, [line.saleItemId]: v as Condition }))}>
                        <SelectTrigger className="w-full" aria-label={`Condition of ${line.productName}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(["SELLABLE", "DAMAGED"] as const).map((c) => (
                            <SelectItem key={c} value={c}>
                              {RETURN_CONDITION_INFO[c].label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="mt-1 text-xs text-muted-foreground">Goes to {locationNames[conditions[line.saleItemId] ?? "SELLABLE"].toLowerCase()}</p>
                    </TableCell>
                    <TableCell className="pt-4 text-right tabular-nums">{value ? formatAmount(value) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {errors.lines && <p className="text-sm text-destructive">{errors.lines}</p>}
          <div className="flex justify-end gap-4 text-sm font-semibold">
            <span>Total</span>
            <span className="tabular-nums">
              {currency} {formatAmount(total)}
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Reason and refund</CardTitle>
          <CardDescription>
            {due.gt(0) ? `${currency} ${formatAmount(due)} is still owed on this sale: the return reduces that first.` : "This sale was paid in full, so the value is refunded."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <Field data-invalid={errors.reason ? true : undefined}>
            <FieldLabel htmlFor="reason">Reason</FieldLabel>
            <Input
              id="reason"
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Wrong part for the vehicle"
              aria-invalid={!!errors.reason}
            />
            <FieldError errors={errors.reason ? [{ message: errors.reason }] : []} />
          </Field>
          <Field className="md:col-span-2">
            <FieldLabel htmlFor="notes">Notes (optional)</FieldLabel>
            <Textarea id="notes" rows={2} value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {total.gt(0) && total.minus(refund).gt(0) && (
            <p className="text-sm md:col-span-2">
              Taken off what the customer owes: <span className="font-semibold tabular-nums">{currency} {formatAmount(total.minus(refund))}</span>
              {refund.isZero() && <span className="text-muted-foreground"> · nothing to refund</span>}
            </p>
          )}
          {refund.gt(0) && (
            <div className="space-y-4 rounded-lg border p-4 md:col-span-2">
              <p className="text-sm">
                Refund to the customer: <span className="text-lg font-semibold tabular-nums">{currency} {formatAmount(refund)}</span>
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field data-invalid={errors.refund ? true : undefined}>
                  <FieldLabel htmlFor="refund-method">Refund by</FieldLabel>
                  <Select value={refundMethodId} onValueChange={setRefundMethodId}>
                    <SelectTrigger id="refund-method" className="w-full" aria-invalid={!!errors.refund}>
                      <SelectValue placeholder="Choose" />
                    </SelectTrigger>
                    <SelectContent>
                      {paymentMethods.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldError errors={errors.refund ? [{ message: errors.refund }] : []} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="refund-reference">Reference (optional)</FieldLabel>
                  <Input id="refund-reference" value={refundReference} maxLength={100} onChange={(e) => setRefundReference(e.target.value)} placeholder="e.g. card refund approval" />
                </Field>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" asChild>
          <Link href={`/sales/${sale.id}`}>Cancel</Link>
        </Button>
        <Button type="submit" disabled={pending}>
          {pending && <Spinner />}
          Post return
        </Button>
      </div>
      <p className="text-right text-xs text-muted-foreground">Posted returns can&apos;t be edited or deleted.</p>
    </form>
  );
}
