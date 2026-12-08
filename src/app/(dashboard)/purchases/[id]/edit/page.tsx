import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { PurchaseForm } from "@/components/purchases/purchase-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { toDateOnly } from "@/lib/dates";
import { uuid } from "@/lib/validations/common";
import { getPurchase } from "@/services/purchase.service";
import { lookupPurchaseProducts } from "@/services/inventory.service";
import { listSupplierOptions } from "@/services/supplier.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Edit purchase" };

const optionalAmount = (v: { toString(): string }) => (v.toString() === "0" ? "" : v.toString());

export default async function EditPurchasePage({ params }: PageProps<"/purchases/[id]/edit">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.manage")) return <AccessDenied message="You need the 'manage purchases' permission to edit purchases." />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const purchase = await getPurchase(user, id.data).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  if (purchase.status !== "DRAFT") redirect(`/purchases/${purchase.id}`);
  const [suppliers, products, localization] = await Promise.all([
    listSupplierOptions(user, { includeId: purchase.supplierId }),
    lookupPurchaseProducts(user, { ids: purchase.items.map((i) => i.productId) }),
    getSetting("localization"),
  ]);

  return (
    <>
      <PageHeader title={`Edit ${purchase.purchaseNumber}`} description="Drafts can be changed freely until the goods are received." />
      <PurchaseForm
        purchaseId={purchase.id}
        purchaseNumber={purchase.purchaseNumber}
        initial={{
          supplierId: purchase.supplierId,
          supplierInvoiceNumber: purchase.supplierInvoiceNumber ?? "",
          supplierInvoiceDate: purchase.supplierInvoiceDate ? toDateOnly(purchase.supplierInvoiceDate) : "",
          dueDate: purchase.dueDate ? toDateOnly(purchase.dueDate) : "",
          discountAmount: optionalAmount(purchase.discountAmount),
          taxAmount: optionalAmount(purchase.taxAmount),
          notes: purchase.notes ?? "",
          charges: purchase.charges.map((c) => ({ description: c.description, amount: c.amount.toString() })),
          lines: purchase.items.map((i) => ({ productId: i.productId, quantity: i.quantity.toString(), unitCost: i.unitCost.toString(), discount: optionalAmount(i.discountAmount) })),
        }}
        initialProducts={products}
        suppliers={suppliers}
        currency={localization.currency}
      />
    </>
  );
}
