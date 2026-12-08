import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shared/states";
import { ReceiptLine, ReceiptPaper, ReceiptRule, ReceiptShop } from "@/components/sales/receipt";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { dec, formatAmount } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { uuid } from "@/lib/validations/common";
import { getSale } from "@/services/sale.service";
import { getAllSettings } from "@/services/settings.service";

export const metadata: Metadata = { title: "Receipt" };

/** 80 mm till receipt. ?autoprint=1 opens the print dialog straight away (used by the POS). */
export default async function SaleReceiptPage({ params, searchParams }: PageProps<"/sales/[id]/receipt">) {
  const user = await requirePageUser();
  if (!can(user, "sales.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const autoprint = (await searchParams).autoprint === "1";
  const [sale, settings] = await Promise.all([
    getSale(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getAllSettings(),
  ]);
  const shop = settings["shop.profile"];
  const taxed = !sale.taxTotal.isZero();
  const voided = sale.status === "VOIDED";
  const customer = sale.customer ? `${sale.customer.name} (${sale.customer.code})` : sale.walkInName;
  const onAccount = sale.grandTotal.minus(dec(sale.paidAtTill));

  return (
    <ReceiptPaper autoprint={autoprint && !voided}>
      <ReceiptShop shop={shop} taxNumber={taxed ? settings.tax.registrationNumber : null} />
      <ReceiptRule />
      <p className="text-center font-bold">{voided ? "*** VOIDED ***" : taxed ? "TAX INVOICE" : "RECEIPT"}</p>
      <ReceiptLine label="Invoice" value={sale.invoiceNumber} />
      <ReceiptLine label="Date" value={formatDateTime(sale.soldAt, settings.localization.timezone)} />
      <ReceiptLine label="Cashier" value={sale.soldBy.fullName} />
      {customer && <ReceiptLine label="Customer" value={customer} />}
      {!sale.customer && sale.walkInPhone && <ReceiptLine label="Phone" value={sale.walkInPhone} />}
      <ReceiptRule />
      {sale.items.map((item) => {
        const discount = item.discountAmount.plus(item.billDiscountShare);
        return (
          <div key={item.id} className="mb-1 break-inside-avoid">
            <p className="break-words">{item.productName}</p>
            <ReceiptLine
              label={
                <span className="pl-2">
                  {formatQty(item.quantity)} {item.unit} × {formatAmount(item.unitPrice)}
                </span>
              }
              value={formatAmount(item.grossAmount)}
            />
            {!discount.isZero() && <ReceiptLine label={<span className="pl-2">Discount</span>} value={`-${formatAmount(discount)}`} />}
          </div>
        );
      })}
      <ReceiptRule />
      <ReceiptLine label="Subtotal" value={formatAmount(sale.subtotal)} />
      {!sale.discountTotal.isZero() && <ReceiptLine label="Discount" value={`-${formatAmount(sale.discountTotal)}`} />}
      {taxed && <ReceiptLine label={sale.pricesIncludeTax ? "Tax included" : "Tax"} value={formatAmount(sale.taxTotal)} />}
      <ReceiptLine label={`TOTAL ${sale.currency}`} value={formatAmount(sale.grandTotal)} strong />
      <ReceiptRule />
      {sale.payments.map((p) => (
        <div key={p.id}>
          <ReceiptLine label={p.paymentMethod.name} value={formatAmount(p.tenderedAmount ?? p.amount)} />
          {p.reference && <p className="pl-2">Ref {p.reference}</p>}
        </div>
      ))}
      {dec(sale.changeAmount).gt(0) && <ReceiptLine label="Change" value={formatAmount(sale.changeAmount)} strong />}
      {onAccount.gt(0) && (
        <>
          <ReceiptLine label="ON ACCOUNT" value={formatAmount(onAccount)} strong />
          {sale.dueDate && <ReceiptLine label="Due by" value={formatDateOnly(sale.dueDate)} />}
        </>
      )}
      {!sale.returnedAmount.isZero() && (
        <>
          <ReceiptRule />
          <ReceiptLine label="Returned since" value={`-${formatAmount(sale.returnedAmount)}`} />
        </>
      )}
      {sale.notes && (
        <>
          <ReceiptRule />
          <p className="whitespace-pre-line">{sale.notes}</p>
        </>
      )}
      <ReceiptRule />
      <p className="text-center">
        {sale.items.length} {sale.items.length === 1 ? "item" : "items"} · {formatQty(sale.items.reduce((s, i) => s.plus(dec(i.quantity)), dec(0)))} units
      </p>
      {onAccount.gt(0) && !voided && <div className="mt-6 border-t border-black pt-1 text-center">Received the goods on credit · customer signature</div>}
      {shop.receiptFooter && <p className="mt-1 text-center whitespace-pre-line">{shop.receiptFooter}</p>}
      {settings.sales.returnWindowDays > 0 && <p className="mt-1 text-center">Returns accepted within {settings.sales.returnWindowDays} days with this receipt.</p>}
    </ReceiptPaper>
  );
}
