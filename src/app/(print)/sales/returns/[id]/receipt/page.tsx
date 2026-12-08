import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shared/states";
import { ReceiptLine, ReceiptPaper, ReceiptRule, ReceiptShop } from "@/components/sales/receipt";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateTime } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { RETURN_CONDITION_INFO, saleCustomerName } from "@/lib/sales/labels";
import { uuid } from "@/lib/validations/common";
import { getSalesReturn } from "@/services/sales-return.service";
import { getAllSettings } from "@/services/settings.service";

export const metadata: Metadata = { title: "Return receipt" };

/** 80 mm receipt for a customer return: what came back and how the money was refunded. */
export default async function SalesReturnReceiptPage({ params, searchParams }: PageProps<"/sales/returns/[id]/receipt">) {
  const user = await requirePageUser();
  if (!can(user, "sales.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const autoprint = (await searchParams).autoprint === "1";
  const [ret, settings] = await Promise.all([
    getSalesReturn(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getAllSettings(),
  ]);

  return (
    <ReceiptPaper autoprint={autoprint}>
      <ReceiptShop shop={settings["shop.profile"]} taxNumber={ret.taxAmount.isZero() ? null : settings.tax.registrationNumber} />
      <ReceiptRule />
      <p className="text-center font-bold">{ret.taxAmount.isZero() ? "RETURN RECEIPT" : "CREDIT NOTE"}</p>
      <ReceiptLine label="Return" value={ret.returnNumber} />
      <ReceiptLine label="For invoice" value={ret.sale.invoiceNumber} />
      <ReceiptLine label="Date" value={formatDateTime(ret.createdAt, settings.localization.timezone)} />
      <ReceiptLine label="Customer" value={saleCustomerName({ customer: ret.customer, walkInName: ret.sale.walkInName })} />
      <ReceiptLine label="By" value={ret.createdBy.fullName} />
      <ReceiptRule />
      {ret.items.map((item) => (
        <div key={item.id} className="mb-1 break-inside-avoid">
          <p className="break-words">{item.saleItem.productName}</p>
          <ReceiptLine
            label={
              <span className="pl-2">
                {formatQty(item.quantity)} {item.saleItem.unit} · {RETURN_CONDITION_INFO[item.condition].label.toLowerCase()}
              </span>
            }
            value={formatAmount(item.lineTotal)}
          />
        </div>
      ))}
      <ReceiptRule />
      {!ret.taxAmount.isZero() && <ReceiptLine label="Tax included" value={formatAmount(ret.taxAmount)} />}
      <ReceiptLine label="TOTAL" value={formatAmount(ret.totalAmount)} strong />
      {!ret.refundAmount.isZero() && <ReceiptLine label={`Refunded (${ret.refundMethod?.name})`} value={formatAmount(ret.refundAmount)} />}
      {!ret.creditAmount.isZero() && <ReceiptLine label="Off the account" value={formatAmount(ret.creditAmount)} />}
      <ReceiptRule />
      <p>Reason: {ret.reason}</p>
      <div className="mt-6 border-t border-black pt-1 text-center">Customer signature</div>
    </ReceiptPaper>
  );
}
