import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shared/states";
import { PrintButton } from "@/components/shared/print-button";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { publicImageUrl } from "@/lib/storage/constants";
import { uuid } from "@/lib/validations/common";
import { getPurchase } from "@/services/purchase.service";
import { getShopLogoPath } from "@/services/shop-logo.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Print purchase" };

/**
 * A received purchase prints as a goods received note (GRN); a draft prints as a purchase order
 * to send to the supplier.
 */
export default async function PrintPurchasePage({ params }: PageProps<"/purchases/[id]/print">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [purchase, shop, localization, logo] = await Promise.all([
    getPurchase(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("shop.profile"),
    getSetting("localization"),
    getShopLogoPath(),
  ]);
  if (purchase.status === "CANCELLED") notFound();
  const received = purchase.status === "RECEIVED";
  const title = received ? "Goods received note" : "Purchase order";
  const anyDiscount = purchase.items.some((i) => !i.discountAmount.isZero());
  const tz = localization.timezone;

  return (
    <article className="space-y-6 text-sm">
      <div className="flex justify-end print:hidden">
        <PrintButton />
      </div>

      <header className="flex items-start justify-between gap-6 border-b pb-4">
        <div className="flex items-start gap-3">
          {logo && <Image src={publicImageUrl(logo)} alt="" width={64} height={64} className="size-16 object-contain" unoptimized />}
          <div>
            <p className="text-lg font-semibold">{shop.name}</p>
            {shop.address && <p className="whitespace-pre-line">{shop.address}</p>}
            <p>{[shop.phone, shop.email].filter(Boolean).join(" · ")}</p>
            {shop.businessRegistrationNo && <p>Reg. no. {shop.businessRegistrationNo}</p>}
          </div>
        </div>
        <div className="text-right">
          <h1 className="text-xl font-semibold uppercase">{title}</h1>
          <p className="font-mono text-base">{purchase.purchaseNumber}</p>
          <p>{received ? `Received ${formatDateTime(purchase.receivedAt!, tz)}` : `Date ${formatDateTime(purchase.createdAt, tz)}`}</p>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-6">
        <div>
          <p className="text-xs font-semibold uppercase text-neutral-500">Supplier</p>
          <p className="font-medium">{purchase.supplier.name}</p>
          <p className="font-mono text-xs">{purchase.supplier.code}</p>
          {purchase.supplier.address && <p className="whitespace-pre-line">{purchase.supplier.address}</p>}
          {purchase.supplier.phone && <p>{purchase.supplier.phone}</p>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 self-start">
          {purchase.supplierInvoiceNumber && (
            <>
              <dt className="text-neutral-500">Supplier invoice</dt>
              <dd>{purchase.supplierInvoiceNumber}</dd>
            </>
          )}
          {purchase.supplierInvoiceDate && (
            <>
              <dt className="text-neutral-500">Invoice date</dt>
              <dd>{formatDateOnly(purchase.supplierInvoiceDate)}</dd>
            </>
          )}
          {purchase.dueDate && (
            <>
              <dt className="text-neutral-500">Payment due</dt>
              <dd>{formatDateOnly(purchase.dueDate)}</dd>
            </>
          )}
          <dt className="text-neutral-500">Deliver to</dt>
          <dd>{purchase.location.name}</dd>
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
            <th className="py-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {purchase.items.map((item, i) => (
            <tr key={item.id} className="border-b align-top break-inside-avoid">
              <td className="py-2 pr-2">{i + 1}</td>
              <td className="py-2 pr-2">
                {item.product.name}
                <div className="font-mono text-xs text-neutral-500">{item.product.sku}</div>
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">
                {formatQty(item.quantity)} {item.product.unit}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">{formatAmount(item.unitCost)}</td>
              {anyDiscount && <td className="py-2 pr-2 text-right tabular-nums">{item.discountAmount.isZero() ? "" : formatAmount(item.discountAmount)}</td>}
              <td className="py-2 text-right tabular-nums">{formatAmount(item.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <section className="ml-auto w-72 space-y-1">
        <Line label="Products" value={formatAmount(purchase.subtotal)} />
        {purchase.charges.map((c) => (
          <Line key={c.id} label={c.description} value={formatAmount(c.amount)} />
        ))}
        {!purchase.taxAmount.isZero() && <Line label="Tax" value={formatAmount(purchase.taxAmount)} />}
        {!purchase.discountAmount.isZero() && <Line label="Discount" value={formatAmount(purchase.discountAmount.negated())} />}
        <div className="flex justify-between border-t pt-1 text-base font-semibold">
          <span>Total ({localization.currency})</span>
          <span className="tabular-nums">{formatAmount(purchase.grandTotal)}</span>
        </div>
        {received && !purchase.paidAmount.isZero() && <Line label="Paid" value={formatAmount(purchase.paidAmount)} />}
      </section>

      {purchase.notes && <p className="whitespace-pre-line">Notes: {purchase.notes}</p>}

      <footer className="grid grid-cols-2 gap-12 pt-12">
        <div className="border-t pt-1 text-center text-xs text-neutral-500">{received ? `Received by${purchase.receivedBy ? ` (${purchase.receivedBy.fullName})` : ""}` : "Prepared by"}</div>
        <div className="border-t pt-1 text-center text-xs text-neutral-500">{received ? "Checked by" : "Authorised by"}</div>
      </footer>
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
