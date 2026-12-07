import type { Metadata } from "next";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { PaymentMethodsCard } from "@/components/settings/payment-methods";
import { LogoCard } from "@/components/settings/logo-card";
import {
  InventoryRulesForm,
  LocalizationForm,
  NumberingForm,
  SalesRulesForm,
  ShopProfileForm,
} from "@/components/settings/setting-forms";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { localYear } from "@/lib/dates";
import { getAllSettings } from "@/services/settings.service";
import { listPaymentMethods } from "@/services/payment-method.service";
import { getShopLogoPath } from "@/services/shop-logo.service";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requirePageUser();
  if (!can(user, "settings.view")) return <AccessDenied />;

  const [settings, methods, logoPath] = await Promise.all([
    getAllSettings(),
    listPaymentMethods(user, { includeInactive: true }),
    getShopLogoPath(),
  ]);
  const readOnly = !can(user, "settings.manage");

  return (
    <>
      <PageHeader
        title="Settings"
        description={readOnly ? "You can view settings. Only the owner can change them." : "Business details and rules used across the system."}
      />
      <Tabs defaultValue="shop">
        <TabsList className="flex-wrap">
          <TabsTrigger value="shop">Shop</TabsTrigger>
          <TabsTrigger value="numbering">Numbering</TabsTrigger>
          <TabsTrigger value="rules">Sales & inventory</TabsTrigger>
          <TabsTrigger value="payments">Payment methods</TabsTrigger>
        </TabsList>
        <TabsContent value="shop" className="space-y-4">
          <ShopProfileForm value={settings["shop.profile"]} readOnly={readOnly} />
          <LogoCard logoPath={logoPath} readOnly={readOnly} />
          <LocalizationForm value={settings.localization} readOnly={readOnly} />
        </TabsContent>
        <TabsContent value="numbering">
          <NumberingForm value={settings.numbering} readOnly={readOnly} currentYear={localYear(new Date(), settings.localization.timezone)} />
        </TabsContent>
        <TabsContent value="rules" className="space-y-4">
          <SalesRulesForm value={settings.sales} readOnly={readOnly} />
          <InventoryRulesForm value={settings.inventory} readOnly={readOnly} />
        </TabsContent>
        <TabsContent value="payments">
          <PaymentMethodsCard methods={methods} readOnly={readOnly} />
        </TabsContent>
      </Tabs>
    </>
  );
}
