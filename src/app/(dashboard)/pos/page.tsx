import type { Metadata } from "next";
import { AccessDenied } from "@/components/shared/states";
import { Pos } from "@/components/sales/pos";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { listPaymentMethods } from "@/services/payment-method.service";
import { posCatalogOptions } from "@/services/sale.service";
import { getAllSettings } from "@/services/settings.service";

export const metadata: Metadata = { title: "Point of sale" };

export default async function PosPage() {
  const user = await requirePageUser();
  if (!can(user, "sales.create")) return <AccessDenied message="You need the 'use the POS' permission." />;
  const [methods, settings, catalog] = await Promise.all([listPaymentMethods(user), getAllSettings(), posCatalogOptions(user)]);

  return (
    <Pos
      userId={user.id}
      currency={settings.localization.currency}
      maxDiscountPercent={settings.sales.maxDiscountPercent}
      canOverrideDiscount={can(user, "sales.discount_override")}
      canOverrideCredit={can(user, "credit.override")}
      canAddCustomer={can(user, "customers.manage")}
      taxEnabled={settings.tax.enabled}
      pricesIncludeTax={settings.tax.pricesIncludeTax}
      paymentMethods={methods.map((m) => ({ id: m.id, name: m.name, kind: m.kind }))}
      catalog={catalog}
      canViewSales={can(user, "sales.view")}
    />
  );
}
