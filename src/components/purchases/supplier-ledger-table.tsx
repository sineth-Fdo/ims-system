import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { dec, formatAmount } from "@/lib/money";
import { SUPPLIER_LEDGER_LABELS } from "@/lib/purchases/labels";
import type { SupplierLedgerRow } from "@/services/supplier-account.service";

/** The supplier's account statement: + adds to what the shop owes, − reduces it. */
export function SupplierLedgerTable({ rows, timeZone }: { rows: SupplierLedgerRow[]; timeZone: string }) {
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Date</TableHead>
            <TableHead>Entry</TableHead>
            <TableHead className="hidden md:table-cell">Details</TableHead>
            <TableHead className="text-right">Owed more</TableHead>
            <TableHead className="text-right">Owed less</TableHead>
            <TableHead className="text-right">Balance</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const amount = dec(r.amount);
            const doc = r.purchaseId
              ? { href: `/purchases/${r.purchaseId}`, number: r.purchaseNumber }
              : r.paymentId
                ? { href: `/purchases/payments/${r.paymentId}`, number: r.paymentNumber }
                : r.returnId
                  ? { href: `/purchases/returns/${r.returnId}`, number: r.returnNumber }
                  : null;
            return (
              <TableRow key={r.id}>
                <TableCell className="text-sm whitespace-nowrap">{formatDateTime(r.createdAt, timeZone)}</TableCell>
                <TableCell>
                  <div>{SUPPLIER_LEDGER_LABELS[r.type] ?? r.type}</div>
                  {doc && (
                    <Link href={doc.href} className="font-mono text-xs hover:underline">
                      {doc.number}
                    </Link>
                  )}
                </TableCell>
                <TableCell className="hidden max-w-72 truncate text-sm text-muted-foreground md:table-cell" title={r.description}>
                  {r.description}
                </TableCell>
                <TableCell className="text-right tabular-nums">{amount.gt(0) ? formatAmount(amount) : ""}</TableCell>
                <TableCell className="text-right tabular-nums">{amount.lt(0) ? formatAmount(amount.negated()) : ""}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{formatAmount(r.balanceAfter)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
