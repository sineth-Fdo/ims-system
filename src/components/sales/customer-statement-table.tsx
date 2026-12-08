import Link from "next/link";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { dec, formatAmount } from "@/lib/money";
import { CUSTOMER_LEDGER_LABELS } from "@/lib/sales/labels";
import type { CustomerStatement } from "@/services/customer-account.service";

/**
 * The customer's account statement for a period (CRD-06): balance brought forward, each entry with
 * the balance after it, and the closing balance. + the customer owes more, − they owe less.
 * `print` drops the links (the printed copy goes to the customer).
 */
export function CustomerStatementTable({ statement, timeZone, print = false }: { statement: CustomerStatement; timeZone: string; print?: boolean }) {
  return (
    <div className={print ? "" : "rounded-lg border"}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Date</TableHead>
            <TableHead>Entry</TableHead>
            <TableHead className={print ? "" : "hidden md:table-cell"}>Details</TableHead>
            <TableHead className="text-right">Charged</TableHead>
            <TableHead className="text-right">Paid / credited</TableHead>
            <TableHead className="text-right">Balance</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow className="bg-muted/40">
            <TableCell className="text-sm whitespace-nowrap">{formatDateOnly(statement.from)}</TableCell>
            <TableCell colSpan={4} className="font-medium">
              Balance brought forward
            </TableCell>
            <TableCell className="text-right font-medium tabular-nums">{formatAmount(statement.openingBalance)}</TableCell>
          </TableRow>
          {statement.entries.map((r) => {
            const amount = dec(r.amount);
            const doc = r.saleId
              ? { href: `/sales/${r.saleId}`, number: r.invoiceNumber }
              : r.paymentId
                ? { href: `/sales/payments/${r.paymentId}`, number: r.receiptNumber }
                : r.returnId
                  ? { href: `/sales/returns/${r.returnId}`, number: r.returnNumber }
                  : null;
            return (
              <TableRow key={r.id}>
                <TableCell className="text-sm whitespace-nowrap">{formatDateTime(r.createdAt, timeZone)}</TableCell>
                <TableCell>
                  <div>{CUSTOMER_LEDGER_LABELS[r.type] ?? r.type}</div>
                  {doc &&
                    (print ? (
                      <span className="font-mono text-xs">{doc.number}</span>
                    ) : (
                      <Link href={doc.href} className="font-mono text-xs hover:underline">
                        {doc.number}
                      </Link>
                    ))}
                </TableCell>
                <TableCell className={print ? "text-xs" : "hidden max-w-72 truncate text-sm text-muted-foreground md:table-cell"} title={r.description}>
                  {r.description}
                </TableCell>
                <TableCell className="text-right tabular-nums">{amount.gt(0) ? formatAmount(amount) : ""}</TableCell>
                <TableCell className="text-right tabular-nums">{amount.lt(0) ? formatAmount(amount.negated()) : ""}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{formatAmount(r.balanceAfter)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={3} className="font-medium">
              Totals for the period · balance on {formatDateOnly(statement.to)}
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatAmount(statement.charged)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatAmount(statement.credited)}</TableCell>
            <TableCell className="text-right font-semibold tabular-nums">{formatAmount(statement.closingBalance)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}
