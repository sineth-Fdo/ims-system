import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { PurchaseReturnForm, type ReturnableItem } from "@/components/purchases/purchase-return-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { dec } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { getPurchase } from "@/services/purchase.service";
import { getStockByProduct, getStockLocations } from "@/services/inventory.service";
import { listPaymentMethods } from "@/services/payment-method.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Return to supplier" };

export default async function PurchaseReturnPage({ params }: PageProps<"/purchases/[id]/return">) {
  const user = await requirePageUser();
  if (!can(user, "returns.purchases")) return <AccessDenied message="You need the 'return stock to suppliers' permission." />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const purchase = await getPurchase(user, id.data).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  if (purchase.status !== "RECEIVED") redirect(`/purchases/${purchase.id}`);
  const open = purchase.items.filter((i) => dec(i.quantity).gt(dec(i.returnedQuantity)));
  const [stock, locations, methods, localization] = await Promise.all([
    getStockByProduct(open.map((i) => i.productId)),
    getStockLocations(),
    listPaymentMethods(user),
    getSetting("localization"),
  ]);

  const items: ReturnableItem[] = open.map((i) => ({
    id: i.id,
    name: i.product.name,
    sku: i.product.sku,
    unit: i.product.unit,
    allowFractionalQty: i.product.allowFractionalQty,
    remaining: dec(i.quantity).minus(dec(i.returnedQuantity)).toString(),
    valueLeft: dec(i.landedTotal).minus(dec(i.returnedValue)).toFixed(2),
    landedUnitCost: i.landedUnitCost.toString(),
    mainStock: stock.get(i.productId)?.main ?? "0",
    damagedStock: stock.get(i.productId)?.damaged ?? "0",
  }));

  return (
    <>
      <PageHeader title={`Return goods from ${purchase.purchaseNumber}`} description={`To ${purchase.supplier.name}. Reduces stock and what you owe.`} />
      {items.length === 0 ? (
        <EmptyState title="Everything has been returned" description="All goods on this purchase have already gone back to the supplier." />
      ) : (
        <PurchaseReturnForm
          purchase={{ id: purchase.id, purchaseNumber: purchase.purchaseNumber, supplierName: purchase.supplier.name, amountDue: purchase.amountDue }}
          items={items}
          paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
          locationNames={{ MAIN: locations.main.name, DAMAGED: locations.damaged.name }}
          currency={localization.currency}
        />
      )}
    </>
  );
}
