"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api, ApiError, errorMessage } from "@/lib/api/client";
import { dec, formatAmount } from "@/lib/money";
import { formatDateOnly } from "@/lib/dates";
import { supplierPaymentSchema } from "@/lib/validations/purchases";
import type { OpenDocuments } from "@/services/supplier-payment.service";
import type { SupplierOption } from "@/services/supplier.service";

const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/;
type Doc = OpenDocuments["documents"][number];
const docKey = (d: Pick<Doc, "kind" | "id">) => `${d.kind}:${d.id}`;

export function SupplierPaymentForm({
  suppliers,
  paymentMethods,
  initialSupplierId,
  initialDocuments,
  focusPurchaseId,
  today,
  currency,
}: {
  suppliers: SupplierOption[];
  paymentMethods: { id: string; name: string }[];
  initialSupplierId: string;
  initialDocuments: OpenDocuments | null;
  /** Opened from a purchase: pay that bill by default. */
  focusPurchaseId: string | null;
  today: string;
  currency: string;
}) {
  const router = useRouter();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const focusDoc = initialDocuments?.documents.find((d) => d.kind === "purchase" && d.id === focusPurchaseId) ?? null;
  const { form, submit } = useApiForm(supplierPaymentSchema, {
    supplierId: initialSupplierId,
    amount: focusDoc?.amountDue ?? "",
    paymentMethodId: paymentMethods[0]?.id ?? "",
    paidOn: today,
    reference: "",
    notes: "",
    idempotencyKey,
    allocations: [],
  });
  const supplierId = useWatch({ control: form.control, name: "supplierId" });
  const amount = useWatch({ control: form.control, name: "amount" }) ?? "";
  const [docs, setDocs] = useState<OpenDocuments | null>(initialDocuments);
  const [loading, setLoading] = useState(false);
  const [manual, setManual] = useState(!!focusDoc);
  const [split, setSplit] = useState<Record<string, string>>(() => (focusDoc ? { [docKey(focusDoc)]: focusDoc.amountDue } : {}));
  const [splitErrors, setSplitErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!supplierId || docs?.supplier.id === supplierId) return;
    const controller = new AbortController();
    setLoading(true);
    setSplit({});
    setSplitErrors({});
    api<OpenDocuments>(`/api/suppliers/${supplierId}/open-documents`, { signal: controller.signal })
      .then(setDocs)
      .catch((e) => !controller.signal.aborted && toast.error(errorMessage(e)))
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [supplierId, docs?.supplier.id]);

  const documents = docs && docs.supplier.id === supplierId ? docs.documents : [];
  const totalDue = docs && docs.supplier.id === supplierId ? docs.totalDue : null;
  const splitTotal = Object.values(split).reduce((s, v) => (MONEY_RE.test(v.trim()) ? s.plus(dec(v.trim())) : s), dec(0));

  /** How an automatic payment would be shared out (oldest bills first), for the preview column. */
  const autoShare = new Map<string, string>();
  if (!manual && MONEY_RE.test(amount.trim())) {
    let left = dec(amount.trim());
    for (const d of documents) {
      if (left.lte(0)) break;
      const take = left.lt(dec(d.amountDue)) ? left : dec(d.amountDue);
      autoShare.set(docKey(d), take.toFixed(2));
      left = left.minus(take);
    }
  }

  const onSubmit = submit(async (values) => {
    const sent: Doc[] = [];
    let allocations: { purchaseId: string | null; openingBalanceId: string | null; amount: string }[] = [];
    if (manual) {
      const problems: Record<string, string> = {};
      for (const d of documents) {
        const v = split[docKey(d)]?.trim();
        if (!v) continue;
        if (!MONEY_RE.test(v)) problems[docKey(d)] = "Enter an amount";
        else if (dec(v).gt(dec(d.amountDue))) problems[docKey(d)] = `At most ${formatAmount(d.amountDue)}`;
        else if (dec(v).gt(0)) {
          sent.push(d);
          allocations.push({ purchaseId: d.kind === "purchase" ? d.id : null, openingBalanceId: d.kind === "opening" ? d.id : null, amount: v });
        }
      }
      setSplitErrors(problems);
      if (Object.keys(problems).length) return;
      if (!allocations.length) {
        form.setError("amount", { message: "Enter how much goes to at least one bill, or pay the oldest bills first." });
        return;
      }
      if (!splitTotal.eq(dec(values.amount))) {
        form.setError("amount", { message: `The bills add up to ${formatAmount(splitTotal)}; make the payment the same amount.` });
        return;
      }
    } else {
      allocations = [];
    }
    try {
      const saved = await api<{ id: string; paymentNumber: string }>("/api/purchases/payments", { method: "POST", body: { ...values, allocations } });
      toast.success(`Payment ${saved.paymentNumber} recorded.`);
      router.push(`/purchases/payments/${saved.id}`);
      router.refresh();
    } catch (error) {
      // Errors on a bill line come back by position in what we sent: show them on that bill.
      if (error instanceof ApiError) {
        const lineErrors: Record<string, string> = {};
        for (const [field, messages] of Object.entries(error.fieldErrors)) {
          const m = /^allocations\.(\d+)\./.exec(field);
          if (m && sent[Number(m[1])]) lineErrors[docKey(sent[Number(m[1])])] = messages[0];
        }
        if (Object.keys(lineErrors).length) {
          setSplitErrors(lineErrors);
          return;
        }
      }
      throw error;
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Payment</CardTitle>
          <CardDescription>Money paid to a supplier. Recorded payments can&apos;t be edited; void and re-enter a wrong one.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <SelectField control={form.control} name="supplierId" label="Supplier" options={suppliers.map((s) => ({ value: s.id, label: s.name }))} placeholder="Choose a supplier" />
            <TextField
              control={form.control}
              name="amount"
              label={`Amount (${currency})`}
              inputMode="decimal"
              description={totalDue !== null ? `${formatAmount(totalDue)} owed in total` : undefined}
            />
            <SelectField control={form.control} name="paymentMethodId" label="Paid by" options={paymentMethods.map((m) => ({ value: m.id, label: m.name }))} />
            <TextField control={form.control} name="paidOn" label="Date paid" placeholder="YYYY-MM-DD" />
            <TextField control={form.control} name="reference" label="Reference (optional)" placeholder="Cheque or transfer number" />
            <div className="md:col-span-2">
              <TextareaField control={form.control} name="notes" label="Notes (optional)" rows={2} />
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Bills it pays</CardTitle>
          <CardDescription>
            {manual ? "Enter how much of the payment goes to each bill." : "The payment goes to the oldest bills first. Choose bills yourself if the supplier asked you to."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={manual ? "outline" : "secondary"} aria-pressed={!manual} onClick={() => setManual(false)}>
              Oldest bills first
            </Button>
            <Button type="button" size="sm" variant={manual ? "secondary" : "outline"} aria-pressed={manual} onClick={() => setManual(true)}>
              Choose bills
            </Button>
          </div>
          {loading ? (
            <Spinner />
          ) : !supplierId ? (
            <p className="text-sm text-muted-foreground">Choose a supplier to see what is owed.</p>
          ) : documents.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing is owed to this supplier.</p>
          ) : (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Bill</TableHead>
                    <TableHead className="hidden sm:table-cell">Date</TableHead>
                    <TableHead className="hidden sm:table-cell">Due</TableHead>
                    <TableHead className="text-right">Still owed</TableHead>
                    <TableHead className="w-40 text-right">This payment</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {documents.map((d) => {
                    const key = docKey(d);
                    const overdue = d.dueDate !== null && d.dueDate < today;
                    return (
                      <TableRow key={key} className="align-top">
                        <TableCell>
                          {d.kind === "purchase" ? (
                            <Link href={`/purchases/${d.id}`} className="font-mono hover:underline" target="_blank">
                              {d.number}
                            </Link>
                          ) : (
                            d.number
                          )}
                        </TableCell>
                        <TableCell className="hidden text-sm sm:table-cell">{formatDateOnly(d.date)}</TableCell>
                        <TableCell className={`hidden text-sm sm:table-cell ${overdue ? "font-medium text-destructive" : ""}`}>{d.dueDate ? formatDateOnly(d.dueDate) : "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatAmount(d.amountDue)}</TableCell>
                        <TableCell className="text-right">
                          {manual ? (
                            <Field data-invalid={splitErrors[key] ? true : undefined}>
                              <Input
                                inputMode="decimal"
                                aria-label={`Amount for ${d.number}`}
                                aria-invalid={!!splitErrors[key]}
                                className="text-right tabular-nums"
                                value={split[key] ?? ""}
                                onChange={(e) => {
                                  setSplit((s) => ({ ...s, [key]: e.target.value }));
                                  setSplitErrors(({ [key]: _gone, ...rest }) => (void _gone, rest));
                                }}
                              />
                              <FieldError errors={splitErrors[key] ? [{ message: splitErrors[key] }] : []} />
                            </Field>
                          ) : (
                            <span className="tabular-nums text-muted-foreground">{autoShare.has(key) ? formatAmount(autoShare.get(key)!) : "—"}</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          {manual && documents.length > 0 && (
            <div className="flex items-center justify-end gap-3 text-sm">
              <span className="text-muted-foreground">Total of the bills: {formatAmount(splitTotal)}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => form.setValue("amount", splitTotal.toFixed(2), { shouldValidate: true })}>
                Use as payment amount
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" asChild>
          <Link href="/purchases/payments">Cancel</Link>
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting || loading || !documents.length}>
          {form.formState.isSubmitting && <Spinner />}
          Record payment
        </Button>
      </div>
    </form>
  );
}
