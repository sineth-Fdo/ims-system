import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shared/states";
import { ReceiptLine, ReceiptPaper, ReceiptRule, ReceiptShop } from "@/components/sales/receipt";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { getCustomerPayment } from "@/services/customer-payment.service";
import { getCustomerAccount } from "@/services/customer-account.service";
import { getAllSettings } from "@/services/settings.service";

export const metadata: Metadata = { title: "Payment receipt" };

/** 80 mm receipt for money a customer paid on account: what it paid and what they still owe. */
export default async function CustomerPaymentReceiptPage({ params, searchParams }: PageProps<"/sales/payments/[id]/receipt">) {
  const user = await requirePageUser();
  if (!can(user, "customers.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const autoprint = (await searchParams).autoprint === "1";
  const [payment, settings] = await Promise.all([
    getCustomerPayment(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getAllSettings(),
  ]);
  const voided = payment.status === "VOIDED";
  const { balance } = await getCustomerAccount(user, payment.customer.id);

  return (
    <ReceiptPaper autoprint={autoprint && !voided}>
      <ReceiptShop shop={settings["shop.profile"]} />
      <ReceiptRule />
      <p className="text-center font-bold">{voided ? "*** VOIDED ***" : "PAYMENT RECEIPT"}</p>
      <ReceiptLine label="Receipt" value={payment.receiptNumber} />
      <ReceiptLine label="Date" value={formatDateOnly(payment.receivedOn)} />
      <ReceiptLine label="Customer" value={`${payment.customer.name} (${payment.customer.code})`} />
      <ReceiptLine label="Received by" value={payment.createdBy.fullName} />
      <ReceiptRule />
      <ReceiptLine label={`AMOUNT ${settings.localization.currency}`} value={formatAmount(payment.amount)} strong />
      <ReceiptLine label="Paid by" value={payment.paymentMethod.name} />
      {payment.reference && <ReceiptLine label="Ref" value={payment.reference} />}
      <ReceiptRule />
      <p>Paid against:</p>
      {payment.allocations.map((a) => (
        <ReceiptLine
          key={a.id}
          label={<span className="pl-2">{a.sale ? a.sale.invoiceNumber : `Opening balance ${formatDateOnly(a.openingBalance!.asOfDate)}`}</span>}
          value={formatAmount(a.amount)}
        />
      ))}
      <ReceiptRule />
      <ReceiptLine label="Balance still owed" value={formatAmount(balance)} strong />
      <p className="text-center">as of {formatDateTime(new Date(), settings.localization.timezone)}</p>
      {voided && <p className="mt-2 text-center">Voided: {payment.voidReason}</p>}
      <div className="mt-6 border-t border-black pt-1 text-center">Signature</div>
    </ReceiptPaper>
  );
}
