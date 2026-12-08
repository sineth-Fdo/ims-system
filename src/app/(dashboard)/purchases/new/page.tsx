import type { Metadata } from "next";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { PurchaseForm } from "@/components/purchases/purchase-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { uuid } from "@/lib/validations/common";
import { listSupplierOptions } from "@/services/supplier.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "New purchase" };

/** ?supplierId=… pre-selects the supplier (link from the supplier page). */
export default async function NewPurchasePage({ searchParams }: PageProps<"/purchases/new">) {
  const user = await requirePageUser();
  if (!can(user, "purchases.manage")) return <AccessDenied message="You need the 'manage purchases' permission to enter purchases." />;
  const supplierId = uuid.safeParse((await searchParams).supplierId);
  const [suppliers, localization] = await Promise.all([listSupplierOptions(user), getSetting("localization")]);
  if (!suppliers.length) {
    return <EmptyState title="No active suppliers" description="Add the supplier first (Contacts → Suppliers), then enter the purchase." />;
  }
  const preselected = supplierId.success && suppliers.some((s) => s.id === supplierId.data) ? supplierId.data : "";

  return (
    <>
      <PageHeader title="New purchase" description="Saved as a draft. Stock and the supplier's account change only when you receive it." />
      <PurchaseForm
        initial={{ supplierId: preselected, supplierInvoiceNumber: "", supplierInvoiceDate: "", dueDate: "", discountAmount: "", taxAmount: "", notes: "", charges: [], lines: [] }}
        initialProducts={[]}
        suppliers={suppliers}
        currency={localization.currency}
      />
    </>
  );
}
