"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/forms/money-input";
import { formatAmount } from "@/lib/money";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, ApiError, errorMessage } from "@/lib/api/client";
import { adjustmentInputSchema } from "@/lib/validations/inventory";

export type OpeningCandidate = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  brand: string | null;
  allowFractionalQty: boolean;
  purchasePrice: string | null;
};

type Entry = { quantity: string; unitCost: string };

/**
 * Bulk opening stock: type quantities (and costs) for the products on this page, then post them
 * as one OPENING adjustment. Products that get stock disappear from the list, because opening
 * stock is allowed only once, before any other movement.
 */
export function OpeningStockForm({ rows, canSetCost, locationName }: { rows: OpeningCandidate[]; canSetCost: boolean; locationName: string }) {
  const router = useRouter();
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("Opening stock");
  const [saving, setSaving] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const entry = (id: string): Entry => entries[id] ?? { quantity: "", unitCost: "" };
  const set = (id: string, patch: Partial<Entry>) => {
    setEntries((e) => ({ ...e, [id]: { ...entry(id), ...patch } }));
    setErrors((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  };
  const filled = rows.filter((r) => entry(r.id).quantity.trim() !== "");

  async function save() {
    const lines = filled.map((r) => ({
      productId: r.id,
      quantity: entry(r.id).quantity,
      unitCost: canSetCost ? entry(r.id).unitCost || r.purchasePrice || "" : "",
    }));
    const parsed = adjustmentInputSchema.safeParse({ type: "OPENING", reason, idempotencyKey, lines });
    const rowErrors = (fieldErrors: Record<string, string[] | undefined>) => {
      const next: Record<string, string> = {};
      for (const [path, messages] of Object.entries(fieldErrors)) {
        const m = /^lines\.(\d+)\./.exec(path);
        if (m && messages?.[0]) next[lines[Number(m[1])].productId] = messages[0];
      }
      return next;
    };
    if (!parsed.success) {
      const byPath: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) (byPath[issue.path.join(".")] ??= []).push(issue.message);
      setErrors(rowErrors(byPath));
      const general = parsed.error.issues.find((i) => !String(i.path[0] ?? "").startsWith("lines") || i.path.length === 1);
      if (general) toast.error(general.message);
      return;
    }
    setSaving(true);
    try {
      const posted = await api<{ adjustmentNumber: string }>("/api/inventory/adjustments", { method: "POST", body: parsed.data });
      toast.success(`${posted.adjustmentNumber}: opening stock posted for ${lines.length} product(s).`);
      setEntries({});
      setIdempotencyKey(crypto.randomUUID());
      router.refresh();
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fieldErrors).length) setErrors(rowErrors(error.fieldErrors));
      else toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead className="w-36">Quantity on hand</TableHead>
              {canSetCost && <TableHead className="w-40">Cost per unit</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="align-top">
                <TableCell>
                  <div className="font-medium">{r.name}</div>
                  <div className="text-xs text-muted-foreground">
                    <span className="font-mono">{r.sku}</span>
                    {r.brand ? ` · ${r.brand}` : ""} · {r.allowFractionalQty ? r.unit : `whole ${r.unit}`}
                  </div>
                  {errors[r.id] && <p className="mt-1 text-xs text-destructive">{errors[r.id]}</p>}
                </TableCell>
                <TableCell>
                  <Input
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    aria-label={`Quantity of ${r.name}`}
                    aria-invalid={!!errors[r.id]}
                    value={entry(r.id).quantity}
                    onChange={(e) => set(r.id, { quantity: e.target.value })}
                  />
                </TableCell>
                {canSetCost && (
                  <TableCell>
                    <MoneyInput
                      className="text-right"
                      aria-label={`Cost per unit of ${r.name}`}
                      placeholder={r.purchasePrice ? formatAmount(r.purchasePrice) : "Required"}
                      value={entry(r.id).unitCost}
                      onValueChange={(v) => set(r.id, { unitCost: v })}
                    />
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="grid gap-1.5 sm:w-80">
          <Label htmlFor="opening-reason">Reason</Label>
          <Input id="opening-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button onClick={save} disabled={saving || filled.length === 0}>
            {saving && <Spinner />}
            Post opening stock{filled.length ? ` (${filled.length})` : ""}
          </Button>
          <p className="text-xs text-muted-foreground">
            Added to {locationName.toLowerCase()}.{canSetCost ? " An empty cost uses the purchase price shown." : " Costs come from each product's purchase price."}
          </p>
        </div>
      </div>
    </div>
  );
}
