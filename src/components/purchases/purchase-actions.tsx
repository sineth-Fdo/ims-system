"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BanIcon, PackageCheckIcon, PencilIcon, PrinterIcon, Undo2Icon, WalletIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/forms/money-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api, ApiError, errorMessage } from "@/lib/api/client";
import { dec, formatAmount } from "@/lib/money";
import { ReasonDialog } from "./reason-dialog";

const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/;

type Method = { id: string; name: string };

export function PurchaseActions({
  purchase,
  canManage,
  canPay,
  canReturn,
  paymentMethods,
  currency,
}: {
  purchase: { id: string; purchaseNumber: string; status: "DRAFT" | "RECEIVED" | "CANCELLED"; grandTotal: string; amountDue: string; supplierId: string; lineCount: number; canReturnMore: boolean };
  canManage: boolean;
  canPay: boolean;
  canReturn: boolean;
  paymentMethods: Method[];
  currency: string;
}) {
  const router = useRouter();
  const [receiving, setReceiving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const draft = purchase.status === "DRAFT";
  const received = purchase.status === "RECEIVED";

  return (
    <>
      {draft && canManage && (
        <>
          <Button onClick={() => setReceiving(true)}>
            <PackageCheckIcon /> Receive goods
          </Button>
          <Button variant="outline" asChild>
            <Link href={`/purchases/${purchase.id}/edit`}>
              <PencilIcon /> Edit
            </Link>
          </Button>
          <Button variant="outline" onClick={() => setCancelling(true)}>
            <BanIcon /> Cancel purchase
          </Button>
        </>
      )}
      {received && canPay && dec(purchase.amountDue).gt(0) && (
        <Button asChild>
          <Link href={`/purchases/payments/new?supplierId=${purchase.supplierId}&purchaseId=${purchase.id}`}>
            <WalletIcon /> Record payment
          </Link>
        </Button>
      )}
      {received && canReturn && purchase.canReturnMore && (
        <Button variant="outline" asChild>
          <Link href={`/purchases/${purchase.id}/return`}>
            <Undo2Icon /> Return goods
          </Link>
        </Button>
      )}
      {purchase.status !== "CANCELLED" && (
        <Button variant="outline" asChild>
          <Link href={`/purchases/${purchase.id}/print`} target="_blank" rel="noopener">
            <PrinterIcon /> {received ? "Print GRN" : "Print"}
          </Link>
        </Button>
      )}

      {draft && canManage && (
        <>
          <ReceiveDialog open={receiving} onOpenChange={setReceiving} purchase={purchase} canPay={canPay} paymentMethods={paymentMethods} currency={currency} />
          <ReasonDialog
            open={cancelling}
            onOpenChange={setCancelling}
            title={`Cancel ${purchase.purchaseNumber}?`}
            description="The draft is kept on record as cancelled and can't be received or edited afterwards. Nothing was posted, so stock and the supplier's account don't change."
            confirmLabel="Cancel purchase"
            placeholder="e.g. Ordered by mistake"
            onConfirm={async (reason) => {
              await api(`/api/purchases/${purchase.id}/cancel`, { method: "POST", body: { reason } });
              toast.success(`${purchase.purchaseNumber} cancelled.`);
              router.refresh();
            }}
          />
        </>
      )}
    </>
  );
}

function ReceiveDialog({
  open,
  onOpenChange,
  purchase,
  canPay,
  paymentMethods,
  currency,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  purchase: { id: string; purchaseNumber: string; grandTotal: string; lineCount: number };
  canPay: boolean;
  paymentMethods: Method[];
  currency: string;
}) {
  const router = useRouter();
  const [paidNow, setPaidNow] = useState(false);
  const [amount, setAmount] = useState(purchase.grandTotal);
  const [methodId, setMethodId] = useState(paymentMethods[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    const problems: Record<string, string> = {};
    if (paidNow) {
      if (!MONEY_RE.test(amount.trim()) || dec(amount.trim()).lte(0)) problems.amount = "Enter an amount above 0";
      else if (dec(amount.trim()).gt(dec(purchase.grandTotal))) problems.amount = `At most ${formatAmount(purchase.grandTotal)}`;
      if (!methodId) problems.method = "Choose how it was paid";
    }
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setPending(true);
    try {
      const body = { payment: paidNow ? { amount: amount.trim(), paymentMethodId: methodId, reference: reference.trim() } : null };
      const result = await api<{ purchaseNumber: string; paymentNumber: string | null }>(`/api/purchases/${purchase.id}/receive`, { method: "POST", body });
      toast.success(result.paymentNumber ? `${result.purchaseNumber} received; payment ${result.paymentNumber} recorded.` : `${result.purchaseNumber} received. Stock updated.`);
      onOpenChange(false);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors["payment.amount"]) setErrors({ amount: err.fieldErrors["payment.amount"][0] });
      else toast.error(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent>
        <form onSubmit={confirm} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>Receive {purchase.purchaseNumber}?</DialogTitle>
            <DialogDescription>
              Adds the {purchase.lineCount === 1 ? "product" : `${purchase.lineCount} products`} to stock at their landed cost and adds {currency}{" "}
              {formatAmount(purchase.grandTotal)} to what you owe the supplier. A received purchase can&apos;t be edited: mistakes are fixed with a return.
            </DialogDescription>
          </DialogHeader>
          {canPay && (
            <div className="space-y-4 rounded-lg border p-4">
              <Field orientation="horizontal">
                <Checkbox id="paid-now" checked={paidNow} onCheckedChange={(v) => setPaidNow(v === true)} />
                <FieldLabel htmlFor="paid-now">Paid something now</FieldLabel>
              </Field>
              {paidNow && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={errors.amount ? true : undefined}>
                    <FieldLabel htmlFor="pay-amount">Amount paid</FieldLabel>
                    <MoneyInput id="pay-amount" placeholder="0.00" value={amount} onValueChange={setAmount} aria-invalid={!!errors.amount} />
                    <FieldError errors={errors.amount ? [{ message: errors.amount }] : []} />
                  </Field>
                  <Field data-invalid={errors.method ? true : undefined}>
                    <FieldLabel htmlFor="pay-method">Paid by</FieldLabel>
                    <Select value={methodId} onValueChange={setMethodId}>
                      <SelectTrigger id="pay-method" className="w-full" aria-invalid={!!errors.method}>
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
                    <FieldError errors={errors.method ? [{ message: errors.method }] : []} />
                  </Field>
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="pay-reference">Reference (optional)</FieldLabel>
                    <Input id="pay-reference" value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} placeholder="Cheque or transfer number" />
                    <FieldDescription>Recorded as a supplier payment dated today.</FieldDescription>
                  </Field>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
              Back
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Spinner />}
              Receive goods
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
