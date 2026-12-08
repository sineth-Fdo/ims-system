import type { Metadata } from "next";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { SupplierPaymentForm } from "@/components/purchases/supplier-payment-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { localDateString } from "@/lib/dates";
import { uuid } from "@/lib/validations/common";
import { getOpenDocuments } from "@/services/supplier-payment.service";
import { listPaymentMethods } from "@/services/payment-method.service";
import { listSupplierOptions } from "@/services/supplier.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Record supplier payment" };

/** ?supplierId=…&purchaseId=… pre-selects the supplier and the bill (links from a purchase or supplier). */
export default async function NewSupplierPaymentPage({ searchParams }: PageProps<"/purchases/payments/new">) {
  const user = await requirePageUser();
  if (!can(user, "supplier_payments.manage")) return <AccessDenied message="You need the 'supplier payments' permission to record payments." />;
  const params = await searchParams;
  const supplierId = uuid.safeParse(params.supplierId);
  const purchaseId = uuid.safeParse(params.purchaseId);
  const [suppliers, methods, localization] = await Promise.all([listSupplierOptions(user), listPaymentMethods(user), getSetting("localization")]);
  if (!methods.length) return <EmptyState title="No payment methods" description="Turn on at least one payment method in Settings first." />;
  const preselected = supplierId.success && suppliers.some((s) => s.id === supplierId.data) ? supplierId.data : "";
  const documents = preselected ? await getOpenDocuments(user, preselected) : null;

  return (
    <>
      <PageHeader title="Record supplier payment" description="Reduces what you owe the supplier." />
      <SupplierPaymentForm
        suppliers={suppliers}
        paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
        initialSupplierId={preselected}
        initialDocuments={documents}
        focusPurchaseId={purchaseId.success ? purchaseId.data : null}
        today={localDateString(new Date(), localization.timezone)}
        currency={localization.currency}
      />
    </>
  );
}
