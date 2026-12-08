"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, errorMessage } from "@/lib/api/client";
import { dec, formatAmount, minDecimal, roundMoney, type Decimal } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";

const QTY_RE = /^\d{1,9}(\.\d{1,3})?$/;

export type ReturnableItem = {
  id: string;
  name: string;
  sku: string;
  unit: string;
  allowFractionalQty: boolean;
  remaining: string;
  valueLeft: string;
  landedUnitCost: string;
  mainStock: string;
  damagedStock: string;
};

/** The credit a line gives: same rule as the server (the last units take whatever value is left). */
function lineValue(item: ReturnableItem, qty: string): Decimal | null {
  if (!QTY_RE.test(qty.trim())) return null;
  const q = dec(qty.trim());
  if (q.lte(0) || q.gt(dec(item.remaining))) return null;
  if (q.eq(dec(item.remaining))) return dec(item.valueLeft);
  return minDecimal(roundMoney(q.times(dec(item.landedUnitCost))), dec(item.valueLeft));
}

export function PurchaseReturnForm({
  purchase,
  items,
  paymentMethods,
  locationNames,
  currency,
}: {
  purchase: { id: string; purchaseNumber: string; supplierName: string; amountDue: string };
  items: ReturnableItem[];
  paymentMethods: { id: string; name: string }[];
  locationNames: { MAIN: string; DAMAGED: string };
  currency: string;
}) {
  const router = useRouter();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [from, setFrom] = useState<"MAIN" | "DAMAGED">("MAIN");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [refundMethodId, setRefundMethodId] = useState(paymentMethods[0]?.id ?? "");
  const [refundReference, setRefundReference] = useState("");
  const [serverRefund, setServerRefund] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  const values = items.map((item) => ({ item, value: quantities[item.id]?.trim() ? lineValue(item, quantities[item.id]) : null }));
  const total = values.reduce((s, v) => (v.value ? s.plus(v.value) : s), dec(0));
  const due = dec(purchase.amountDue);
  const estimatedRefund = total.minus(minDecimal(total, due.gt(0) ? due : dec(0)));
  const refund = serverRefund ?? (estimatedRefund.gt(0) ? estimatedRefund.toFixed(2) : null);
  const stockAt = (item: ReturnableItem) => (from === "MAIN" ? item.mainStock : item.damagedStock);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const problems: Record<string, string> = {};
    const sent: ReturnableItem[] = [];
    for (const item of items) {
      const q = quantities[item.id]?.trim();
      if (!q) continue;
      if (!QTY_RE.test(q)) problems[item.id] = "Enter a number";
      else if (dec(q).lte(0)) continue;
      else if (dec(q).gt(dec(item.remaining))) problems[item.id] = `At most ${formatQty(item.remaining)}`;
      else if (!item.allowFractionalQty && !Number.isInteger(Number(q))) problems[item.id] = `Whole ${item.unit} only`;
      else sent.push(item);
    }
    if (!reason.trim()) problems.reason = "Enter a reason";
    if (!Object.keys(problems).length && !sent.length) problems.lines = "Enter a quantity for at least one product.";
    if (refund && !refundMethodId) problems.refund = "Choose how the supplier pays you back";
    setErrors(problems);
    if (Object.keys(problems).length) return;

    setPending(true);
    try {
      const body = {
        purchaseId: purchase.id,
        from,
        reason: reason.trim(),
        notes: notes.trim(),
        idempotencyKey,
        lines: sent.map((i) => ({ purchaseItemId: i.id, quantity: quantities[i.id].trim() })),
        refund: refund ? { paymentMethodId: refundMethodId, reference: refundReference.trim() } : null,
      };
      const saved = await api<{ id: string; returnNumber: string }>("/api/purchases/returns", { method: "POST", body });
      toast.success(`${saved.returnNumber} posted. Stock and the supplier's account are updated.`);
      router.push(`/purchases/returns/${saved.id}`);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "REFUND_DETAILS_REQUIRED" && typeof err.details?.refundAmount === "string") {
          setServerRefund(err.details.refundAmount);
          setErrors({ refund: err.message });
          return;
        }
        const lineErrors: Record<string, string> = {};
        for (const [field, messages] of Object.entries(err.fieldErrors)) {
          const m = /^lines\.(\d+)\./.exec(field);
          if (m && sent[Number(m[1])]) lineErrors[sent[Number(m[1])].id] = messages[0];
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
          <CardTitle>Goods going back</CardTitle>
          <CardDescription>
            Each item is credited at what it cost on {purchase.purchaseNumber} (its landed cost). The stock leaves at the same cost.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field className="max-w-sm">
            <FieldLabel htmlFor="from">Take the goods from</FieldLabel>
            <Select value={from} onValueChange={(v) => setFrom(v as "MAIN" | "DAMAGED")}>
              <SelectTrigger id="from" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="MAIN">{locationNames.MAIN}</SelectItem>
                <SelectItem value="DAMAGED">{locationNames.DAMAGED}</SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>Faulty items already moved to damaged stock go back from there.</FieldDescription>
          </Field>
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">Can return</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">In stock there</TableHead>
                  <TableHead className="w-32">Return</TableHead>
                  <TableHead className="text-right">Credit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {values.map(({ item, value }) => {
                  const short = value && dec(quantities[item.id]).gt(dec(stockAt(item)));
                  return (
                    <TableRow key={item.id} className="align-top">
                      <TableCell>
                        <div className="font-medium">{item.name}</div>
                        <div className="font-mono text-xs text-muted-foreground">{item.sku}</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatQty(item.remaining)} <span className="text-xs text-muted-foreground">{item.unit}</span>
                      </TableCell>
                      <TableCell className={`hidden text-right tabular-nums sm:table-cell ${short ? "text-destructive" : ""}`}>{formatQty(stockAt(item))}</TableCell>
                      <TableCell>
                        <Field data-invalid={errors[item.id] ? true : undefined}>
                          <Input
                            inputMode="decimal"
                            aria-label={`Quantity of ${item.name} to return`}
                            aria-invalid={!!errors[item.id]}
                            className="text-right tabular-nums"
                            value={quantities[item.id] ?? ""}
                            onChange={(e) => {
                              setQuantities((q) => ({ ...q, [item.id]: e.target.value }));
                              setServerRefund(null);
                            }}
                          />
                          <FieldError errors={errors[item.id] ? [{ message: errors[item.id] }] : short ? [{ message: "Not enough in stock there" }] : []} />
                        </Field>
                      </TableCell>
                      <TableCell className="pt-4 text-right tabular-nums">{value ? formatAmount(value) : "—"}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {errors.lines && <p className="text-sm text-destructive">{errors.lines}</p>}
          <div className="flex justify-end gap-4 text-sm font-semibold">
            <span>Total credit</span>
            <span className="tabular-nums">
              {currency} {formatAmount(total)}
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Reason and settlement</CardTitle>
          <CardDescription>
            {due.gt(0)
              ? `${currency} ${formatAmount(due)} is still owed on this purchase: the return reduces that first.`
              : "This purchase is already paid, so the supplier pays the value back."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <Field data-invalid={errors.reason ? true : undefined}>
            <FieldLabel htmlFor="reason">Reason</FieldLabel>
            <Input id="reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong part supplied" aria-invalid={!!errors.reason} />
            <FieldError errors={errors.reason ? [{ message: errors.reason }] : []} />
          </Field>
          <Field className="md:col-span-2">
            <FieldLabel htmlFor="notes">Notes (optional)</FieldLabel>
            <Textarea id="notes" rows={2} value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {refund && (
            <div className="space-y-4 rounded-lg border p-4 md:col-span-2">
              <p className="text-sm">
                The supplier pays back <span className="font-semibold tabular-nums">{currency} {formatAmount(refund)}</span>
                {!serverRefund && " (estimate; the exact amount is worked out when you post)"}.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field data-invalid={errors.refund ? true : undefined}>
                  <FieldLabel htmlFor="refund-method">Paid back by</FieldLabel>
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
                  <Input id="refund-reference" value={refundReference} maxLength={100} onChange={(e) => setRefundReference(e.target.value)} />
                </Field>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" asChild>
          <Link href={`/purchases/${purchase.id}`}>Cancel</Link>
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
