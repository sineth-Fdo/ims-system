"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SelectField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, errorMessage } from "@/lib/api/client";
import { labelOptions, PART_NUMBER_TYPE_LABELS } from "@/lib/catalog/constants";
import { partNumberInputSchema } from "@/lib/validations/catalog";
import type { PartNumberType } from "@/generated/prisma/enums";

export type PartNumberView = { id: string; partNumber: string; type: PartNumberType; source: string | null };

/** Cross-reference numbers: searching any of them finds this product. */
export function PartNumbersPanel({ productId, partNumbers, canManage }: { productId: string; partNumbers: PartNumberView[]; canManage: boolean }) {
  const router = useRouter();
  const empty = { partNumber: "", type: "OEM" as const, source: "" };
  const { form, submit } = useApiForm(partNumberInputSchema, empty);
  const [removing, setRemoving] = useState<PartNumberView | null>(null);

  const onSubmit = submit(async (values) => {
    await api(`/api/products/${productId}/part-numbers`, { method: "POST", body: values });
    toast.success(`${values.partNumber} added.`);
    form.reset(empty);
    router.refresh();
  });

  async function remove() {
    if (!removing) return;
    try {
      await api(`/api/products/${productId}/part-numbers/${removing.id}`, { method: "DELETE" });
      toast.success(`${removing.partNumber} removed.`);
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  }

  return (
    <div className="space-y-4">
      {canManage && (
        <form onSubmit={onSubmit} noValidate className="grid items-start gap-3 rounded-lg border p-4 md:grid-cols-[1fr_1fr_1fr_auto]">
          <TextField control={form.control} name="partNumber" label="Part number" placeholder="e.g. 90915-YZZE1" />
          <SelectField control={form.control} name="type" label="Type" options={labelOptions(PART_NUMBER_TYPE_LABELS)} />
          <TextField control={form.control} name="source" label="Source (optional)" placeholder="e.g. Toyota, Denso catalogue" />
          <Button type="submit" className="md:mt-6" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? <Spinner /> : <PlusIcon />} Add
          </Button>
        </form>
      )}
      {partNumbers.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No other part numbers yet. Add OEM and aftermarket numbers so a search by any of them finds this product.
        </p>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Part number</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Source</TableHead>
                {canManage && <TableHead className="w-12"><span className="sr-only">Remove</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {partNumbers.map((pn) => (
                <TableRow key={pn.id}>
                  <TableCell className="font-mono">{pn.partNumber}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{PART_NUMBER_TYPE_LABELS[pn.type]}</Badge>
                  </TableCell>
                  <TableCell>{pn.source ?? "—"}</TableCell>
                  {canManage && (
                    <TableCell>
                      <Button variant="ghost" size="icon-sm" aria-label={`Remove ${pn.partNumber}`} onClick={() => setRemoving(pn)}>
                        <Trash2Icon />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.partNumber}?`}
        description="Searching this number will no longer find this product."
        confirmLabel="Remove"
        destructive
        onConfirm={remove}
      />
    </div>
  );
}
