import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shared/states";
import { PrintButton } from "@/components/shared/print-button";
import { AutoPrint } from "@/components/shared/auto-print";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { dec, formatAmount } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { publicImageUrl } from "@/lib/storage/constants";
import { uuid } from "@/lib/validations/common";
import { getSale } from "@/services/sale.service";
import { getShopLogoPath } from "@/services/shop-logo.service";
import { getAllSettings } from "@/services/settings.service";

export const metadata: Metadata = { title: "Invoice" };

/** A4 invoice (a tax invoice when tax was charged), for customers who need a formal document. */
export default async function SaleInvoicePage({ params, searchParams }: PageProps<"/sales/[id]/invoice">) {
  const user = await requirePageUser();
  if (!can(user, "sales.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const autoprint = (await searchParams).autoprint === "1";
  const [sale, settings, logo] = await Promise.all([
    getSale(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getAllSettings(),
    getShopLogoPath(),
  ]);
  const shop = settings["shop.profile"];
  const tz = settings.localization.timezone;
  const taxed = !sale.taxTotal.isZero();
  const voided = sale.status === "VOIDED";
  const anyDiscount = sale.items.some((i) => !i.discountAmount.plus(i.billDiscountShare).isZero());
  const laterPayments = sale.paymentAllocations.filter((a) => a.payment.status === "POSTED");

  return (
    <article className="relative space-y-6 text-sm">
      <AutoPrint enabled={autoprint && !voided} />
      <div className="flex justify-end print:hidden">
        <PrintButton />
      </div>
      {voided && (
        <p className="pointer-events-none absolute inset-x-0 top-1/3 -rotate-12 text-center text-7xl font-bold tracking-widest text-red-600/25 select-none" aria-hidden>
          VOID
        </p>
      )}

      <header className="flex items-start justify-between gap-6 border-b pb-4">
        <div className="flex items-start gap-3">
          {logo && <Image src={publicImageUrl(logo)} alt="" width={64} height={64} className="size-16 object-contain" unoptimized />}
          <div>
            <p className="text-lg font-semibold">{shop.name}</p>
            {shop.address && <p className="whitespace-pre-line">{shop.address}</p>}
            <p>{[shop.phone, shop.email].filter(Boolean).join(" · ")}</p>
            {shop.businessRegistrationNo && <p>Reg. no. {shop.businessRegistrationNo}</p>}
            {taxed && settings.tax.registrationNumber && <p>Tax reg. no. {settings.tax.registrationNumber}</p>}
          </div>
        </div>
        <div className="text-right">
          <h1 className="text-xl font-semibold uppercase">{taxed ? "Tax invoice" : "Invoice"}</h1>
          <p className="font-mono text-base">{sale.invoiceNumber}</p>
          <p>{formatDateTime(sale.soldAt, tz)}</p>
          {voided && <p className="font-semibold text-red-700">VOIDED — not valid</p>}
        </div>
      </header>

      <section className="grid grid-cols-2 gap-6">
        <div>
          <p className="text-xs font-semibold uppercase text-neutral-500">Bill to</p>
          {sale.customer ? (
            <>
              <p className="font-medium">{sale.customer.name}</p>
              <p className="font-mono text-xs">{sale.customer.code}</p>
              {sale.customer.address && <p className="whitespace-pre-line">{sale.customer.address}</p>}
              {sale.customer.phone && <p>{sale.customer.phone}</p>}
            </>
          ) : (
            <>
              <p className="font-medium">{sale.walkInName ?? "Walk-in customer"}</p>
              {sale.walkInPhone && <p>{sale.walkInPhone}</p>}
            </>
          )}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 self-start">
          <dt className="text-neutral-500">Served by</dt>
          <dd>{sale.soldBy.fullName}</dd>
          <dt className="text-neutral-500">Payment</dt>
          <dd>{sale.payments.length ? [...new Set(sale.payments.map((p) => p.paymentMethod.name))].join(", ") : "—"}</dd>
          <dt className="text-neutral-500">Status</dt>
          <dd>{voided ? "Voided" : sale.paymentStatus === "PAID" ? "Paid" : "Payment due"}</dd>
          {sale.dueDate && !voided && (
            <>
              <dt className="text-neutral-500">Due date</dt>
              <dd className="font-medium">{formatDateOnly(sale.dueDate)}</dd>
            </>
          )}
        </dl>
      </section>

      <table className="w-full border-collapse">
        <thead>
          <tr className="border-y text-left text-xs uppercase text-neutral-500">
            <th className="py-2 pr-2">#</th>
            <th className="py-2 pr-2">Product</th>
            <th className="py-2 pr-2 text-right">Qty</th>
            <th className="py-2 pr-2 text-right">Unit price</th>
            {anyDiscount && <th className="py-2 pr-2 text-right">Discount</th>}
            {taxed && <th className="py-2 pr-2 text-right">Tax</th>}
            <th className="py-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((item, i) => {
            const discount = item.discountAmount.plus(item.billDiscountShare);
            return (
              <tr key={item.id} className="border-b align-top break-inside-avoid">
                <td className="py-2 pr-2">{i + 1}</td>
                <td className="py-2 pr-2">
                  {item.productName}
                  <div className="font-mono text-xs text-neutral-500">{item.sku}</div>
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">
                  {formatQty(item.quantity)} {item.unit}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{formatAmount(item.unitPrice)}</td>
                {anyDiscount && <td className="py-2 pr-2 text-right tabular-nums">{discount.isZero() ? "" : `-${formatAmount(discount)}`}</td>}
                {taxed && (
                  <td className="py-2 pr-2 text-right tabular-nums">
                    {item.taxAmount.isZero() ? "0.00" : formatAmount(item.taxAmount)}
                    <div className="text-xs text-neutral-500">{item.taxRate.toString()}%</div>
                  </td>
                )}
                <td className="py-2 text-right tabular-nums">{formatAmount(item.lineTotal)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <section className="ml-auto w-72 space-y-1">
        <Line label="Subtotal" value={formatAmount(sale.subtotal)} />
        {!sale.discountTotal.isZero() && <Line label="Discount" value={`-${formatAmount(sale.discountTotal)}`} />}
        {taxed && <Line label={sale.pricesIncludeTax ? "Tax (included above)" : "Tax"} value={formatAmount(sale.taxTotal)} />}
        <div className="flex justify-between border-t pt-1 text-base font-semibold">
          <span>Total ({sale.currency})</span>
          <span className="tabular-nums">{formatAmount(sale.grandTotal)}</span>
        </div>
        {sale.payments.map((p) => (
          <Line key={p.id} label={`Paid · ${p.paymentMethod.name}`} value={formatAmount(p.amount)} />
        ))}
        {laterPayments.map((a) => (
          <Line key={a.id} label={`Paid · ${a.payment.receiptNumber} (${formatDateOnly(a.payment.receivedOn)})`} value={formatAmount(a.amount)} />
        ))}
        {!sale.returnedAmount.isZero() && <Line label="Returned since" value={`-${formatAmount(sale.returnedAmount)}`} />}
        {!sale.refundedAmount.isZero() && <Line label="Refunded" value={formatAmount(sale.refundedAmount)} />}
        {dec(sale.changeAmount).gt(0) && <Line label="Change given" value={formatAmount(sale.changeAmount)} />}
        {!voided && dec(sale.amountDue).gt(0) && (
          <div className="flex justify-between border-t pt-1 text-base font-semibold">
            <span>Balance due</span>
            <span className="tabular-nums">{formatAmount(sale.amountDue)}</span>
          </div>
        )}
      </section>

      {sale.notes && <p className="whitespace-pre-line">Notes: {sale.notes}</p>}
      {(shop.receiptFooter || settings.sales.returnWindowDays > 0) && (
        <footer className="border-t pt-3 text-center text-xs text-neutral-600">
          {shop.receiptFooter && <p className="whitespace-pre-line">{shop.receiptFooter}</p>}
          {settings.sales.returnWindowDays > 0 && <p>Goods may be returned within {settings.sales.returnWindowDays} days with this invoice.</p>}
        </footer>
      )}
    </article>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-neutral-500">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
