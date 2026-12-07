"use client";

import { useState } from "react";
import { ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api, errorMessage } from "@/lib/api/client";

type Result = { ok: true; mismatches: [] } | { ok: false; mismatches: { product: string; levelQuantity: string; ledgerQuantity: string }[] };

/** Runs the reconciliation (every stock level must equal the sum of its ledger) on demand. */
export function StockCheckButton() {
  const [running, setRunning] = useState(false);

  async function run() {
    setRunning(true);
    try {
      const result = await api<Result>("/api/inventory/health");
      if (result.ok) {
        toast.success("Stock check passed: every stock level matches its movement history.");
      } else {
        const sample = result.mismatches
          .slice(0, 3)
          .map((m) => `${m.product}: level ${m.levelQuantity}, history ${m.ledgerQuantity}`)
          .join("; ");
        toast.error(`Stock check found ${result.mismatches.length} mismatch(es). Tell the administrator. ${sample}`, { duration: 20_000 });
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setRunning(false);
    }
  }

  return (
    <Button variant="ghost" onClick={run} disabled={running} title="Check that stock levels match the movement history">
      {running ? <Spinner /> : <ShieldCheckIcon />} Stock check
    </Button>
  );
}
