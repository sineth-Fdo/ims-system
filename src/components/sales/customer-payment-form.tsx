"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DateField, MoneyField, SelectField, TextField, TextareaField } from "@/components/forms/fields";
import { MoneyInput } from "@/components/forms/money-input";
import { useApiForm } from "@/components/forms/use-api-form";
import { api, ApiError } from "@/lib/api/client";
import { dec, formatAmount } from "@/lib/money";
import { formatDateOnly } from "@/lib/dates";
import { customerPaymentSchema } from "@/lib/validations/credit";
import type { CustomerOpenInvoices } from "@/services/customer-payment.service";

const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/;
type Invoice = CustomerOpenInvoices["invoices"][number];
const invoiceKey = (d: Pick<Invoice, "kind" | "id">) => `${d.kind}:${d.id}`;

/**
 * Receive money from a customer against their account (CRD-04). By default it pays the oldest
 * invoices first; "Choose invoices" splits it by hand (e.g. the customer says which bill they pay).
 */
export function CustomerPaymentForm({
  open,
  paymentMethods,
  focusSaleId,
  today,
  currency,
}: {
  open: CustomerOpenInvoices;
  paymentMethods: { id: string; name: string }[];
  /** Opened from a sale: pay that invoice by default. */
  focusSaleId: string | null;
  today: string;
  currency: string;
}) {
  const router = useRouter();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const invoices = open.invoices;
  const focus = invoices.find((d) => d.kind === "sale" && d.id === focusSaleId) ?? null;
  const { form, submit } = useApiForm(customerPaymentSchema, {
    customerId: open.customer.id,
    amount: focus?.amountDue ?? open.totalDue,
    paymentMethodId: paymentMethods[0]?.id ?? "",
    receivedOn: today,
    reference: "",
    notes: "",
    idempotencyKey,
    allocations: [],
  });
  const amount = useWatch({ control: form.control, name: "amount" }) ?? "";
  const [manual, setManual] = useState(!!focus);
  const [split, setSplit] = useState<Record<string, string>>(() => (focus ? { [invoiceKey(focus)]: focus.amountDue } : {}));
  const [splitErrors, setSplitErrors] = useState<Record<string, string>>({});
  const splitTotal = Object.values(split).reduce((s, v) => (MONEY_RE.test(v.trim()) ? s.plus(dec(v.trim())) : s), dec(0));
  const typed = MONEY_RE.test(amount.replace(/,/g, "").trim()) ? dec(amount.replace(/,/g, "").trim()) : null;

  /** How an automatic payment would be shared out (oldest first), for the preview column. */
  const autoShare = new Map<string, string>();
  if (!manual && typed) {
    let left = typed;
    for (const d of invoices) {
      if (left.lte(0)) break;
      const take = left.lt(dec(d.amountDue)) ? left : dec(d.amountDue);
      autoShare.set(invoiceKey(d), take.toFixed(2));
      left = left.minus(take);
    }
  }

  const onSubmit = submit(async (values) => {
    const sent: Invoice[] = [];
    let allocations: { saleId: string | null; openingBalanceId: string | null; amount: string }[] = [];
    if (manual) {
      const problems: Record<string, string> = {};
      for (const d of invoices) {
        const v = split[invoiceKey(d)]?.trim();
        if (!v) continue;
        if (!MONEY_RE.test(v)) problems[invoiceKey(d)] = "Enter an amount";
        else if (dec(v).gt(dec(d.amountDue))) problems[invoiceKey(d)] = `At most ${formatAmount(d.amountDue)}`;
        else if (dec(v).gt(0)) {
          sent.push(d);
          allocations.push({ saleId: d.kind === "sale" ? d.id : null, openingBalanceId: d.kind === "opening" ? d.id : null, amount: v });
        }
      }
      setSplitErrors(problems);
      if (Object.keys(problems).length) return;
      if (!allocations.length) {
        form.setError("amount", { message: "Enter how much goes to at least one invoice, or pay the oldest invoices first." });
        return;
      }
      if (!splitTotal.eq(dec(values.amount))) {
        form.setError("amount", { message: `The invoices add up to ${formatAmount(splitTotal)}; make the payment the same amount.` });
        return;
      }
    } else {
      allocations = [];
    }
    try {
      const saved = await api<{ id: string; receiptNumber: string }>("/api/sales/payments", { method: "POST", body: { ...values, allocations } });
      toast.success(`Payment ${saved.receiptNumber} recorded.`);
      router.push(`/sales/payments/${saved.id}?done=1`);
      router.refresh();
    } catch (error) {
      // Errors on an invoice line come back by position in what we sent: show them on that invoice.
      if (error instanceof ApiError) {
        const lineErrors: Record<string, string> = {};
        for (const [field, messages] of Object.entries(error.fieldErrors)) {
          const m = /^allocations\.(\d+)\./.exec(field);
          if (m && sent[Number(m[1])]) lineErrors[invoiceKey(sent[Number(m[1])])] = messages[0];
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
          <CardTitle>Payment from {open.customer.name}</CardTitle>
          <CardDescription>
            Owes {formatAmount(open.totalDue)} in total. A recorded payment can&apos;t be edited; a manager voids a wrong one (or a bounced cheque).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <MoneyField control={form.control} name="amount" label={`Amount received (${currency})`} autoFocus />
            <SelectField control={form.control} name="paymentMethodId" label="Paid by" options={paymentMethods.map((m) => ({ value: m.id, label: m.name }))} />
            <DateField control={form.control} name="receivedOn" label="Date received" today={today} max={today} />
            <TextField control={form.control} name="reference" label="Reference (optional)" placeholder="Cheque, card slip or transfer number" />
            <div className="md:col-span-2">
              <TextareaField control={form.control} name="notes" label="Notes (optional)" rows={2} />
            </div>
          </FieldGroup>
          {typed && typed.gt(dec(open.totalDue)) && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              That is more than the {formatAmount(open.totalDue)} owed. Take only what is owed; give the rest back as change.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Invoices it pays</CardTitle>
          <CardDescription>
            {manual ? "Enter how much of the payment goes to each invoice." : "The payment goes to the oldest invoices first. Choose invoices yourself if the customer asks."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={manual ? "outline" : "secondary"} aria-pressed={!manual} onClick={() => setManual(false)}>
              Oldest invoices first
            </Button>
            <Button type="button" size="sm" variant={manual ? "secondary" : "outline"} aria-pressed={manual} onClick={() => setManual(true)}>
              Choose invoices
            </Button>
          </div>
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice</TableHead>
                  <TableHead className="hidden sm:table-cell">Date</TableHead>
                  <TableHead className="hidden sm:table-cell">Due</TableHead>
                  <TableHead className="text-right">Still owed</TableHead>
                  <TableHead className="w-40 text-right">This payment</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((d) => {
                  const key = invoiceKey(d);
                  const overdue = d.dueDate !== null && d.dueDate < today;
                  return (
                    <TableRow key={key} className="align-top">
                      <TableCell>
                        {d.kind === "sale" ? (
                          <Link href={`/sales/${d.id}`} className="font-mono hover:underline" target="_blank">
                            {d.number}
                          </Link>
                        ) : (
                          d.number
                        )}
                      </TableCell>
                      <TableCell className="hidden text-sm sm:table-cell">{formatDateOnly(d.date)}</TableCell>
                      <TableCell className={`hidden text-sm sm:table-cell ${overdue ? "font-medium text-destructive" : ""}`}>
                        {d.dueDate ? formatDateOnly(d.dueDate) : "—"}
                        {overdue && <span className="block text-xs">Overdue</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatAmount(d.amountDue)}</TableCell>
                      <TableCell className="text-right">
                        {manual ? (
                          <Field data-invalid={splitErrors[key] ? true : undefined}>
                            <MoneyInput
                              aria-label={`Amount for ${d.number}`}
                              aria-invalid={!!splitErrors[key]}
                              className="text-right"
                              placeholder="0.00"
                              value={split[key] ?? ""}
                              onValueChange={(v) => {
                                setSplit((s) => ({ ...s, [key]: v }));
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
          {manual && (
            <div className="flex items-center justify-end gap-3 text-sm">
              <span className="text-muted-foreground">Total of the invoices: {formatAmount(splitTotal)}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => form.setValue("amount", splitTotal.toFixed(2), { shouldValidate: true })}>
                Use as payment amount
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" asChild>
          <Link href={`/customers/${open.customer.id}?tab=account`}>Cancel</Link>
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner />}
          Record payment
        </Button>
      </div>
    </form>
  );
}
