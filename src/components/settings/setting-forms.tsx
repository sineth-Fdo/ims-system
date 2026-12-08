"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { DefaultValues, FieldValues } from "react-hook-form";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { SwitchField, TextareaField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { api } from "@/lib/api/client";
import { formatDocumentNumber } from "@/lib/document-number-format";
import { SETTINGS, type AllSettings, type SettingKey } from "@/lib/settings/definitions";

type FormProps<K extends SettingKey> = { value: AllSettings[K]; readOnly: boolean };

function useSettingForm<K extends SettingKey>(key: K, value: AllSettings[K]) {
  const router = useRouter();
  const schema = SETTINGS[key].schema as unknown as z.ZodType<FieldValues, FieldValues>;
  const { form, submit } = useApiForm(schema, value as DefaultValues<FieldValues>);
  const onSubmit = submit(async (values) => {
    const saved = await api<AllSettings[K]>(`/api/settings/${key}`, { method: "PUT", body: values });
    form.reset(saved as FieldValues);
    toast.success(`${SETTINGS[key].label} saved.`);
    router.refresh();
  });
  return { form, onSubmit };
}

function SettingCard({
  title,
  description,
  readOnly,
  submitting,
  dirty,
  onSubmit,
  children,
}: {
  title: string;
  description: string;
  readOnly: boolean;
  submitting: boolean;
  dirty: boolean;
  onSubmit: (e?: React.BaseSyntheticEvent) => Promise<void>;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate>
          <fieldset disabled={readOnly || submitting}>
            <FieldGroup>{children}</FieldGroup>
          </fieldset>
          {!readOnly && (
            <Button type="submit" className="mt-6" disabled={submitting || !dirty}>
              {submitting && <Spinner />}
              Save
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

export function ShopProfileForm({ value, readOnly }: FormProps<"shop.profile">) {
  const { form, onSubmit } = useSettingForm("shop.profile", value);
  const c = form.control;
  return (
    <SettingCard
      title="Shop profile"
      description="Printed on invoices and receipts."
      readOnly={readOnly}
      submitting={form.formState.isSubmitting}
      dirty={form.formState.isDirty}
      onSubmit={onSubmit}
    >
      <TextField control={c} name="name" label="Shop name" />
      <TextareaField control={c} name="address" label="Address" rows={2} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField control={c} name="phone" label="Phone" type="tel" />
        <TextField control={c} name="email" label="Email" type="email" />
      </div>
      <TextField control={c} name="businessRegistrationNo" label="Business registration no." />
      <TextareaField control={c} name="receiptFooter" label="Receipt footer" rows={2} description="A short message at the bottom of receipts." />
    </SettingCard>
  );
}

export function LocalizationForm({ value, readOnly }: FormProps<"localization">) {
  const { form, onSubmit } = useSettingForm("localization", value);
  return (
    <SettingCard
      title="Currency & time"
      description="The timezone decides where 'today' and 'this month' start in reports."
      readOnly={readOnly}
      submitting={form.formState.isSubmitting}
      dirty={form.formState.isDirty}
      onSubmit={onSubmit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField control={form.control} name="currency" label="Currency code" description="e.g. LKR" />
        <TextField control={form.control} name="timezone" label="Timezone" description="e.g. Asia/Colombo" />
      </div>
    </SettingCard>
  );
}

export function NumberingForm({ value, readOnly, currentYear }: FormProps<"numbering"> & { currentYear: number }) {
  const { form, onSubmit } = useSettingForm("numbering", value);
  const c = form.control;
  const watched = form.watch();
  const fields = [
    ["salePrefix", "Sales invoices"],
    ["purchasePrefix", "Purchases"],
    ["salesReturnPrefix", "Sales returns"],
    ["purchaseReturnPrefix", "Purchase returns"],
    ["customerReceiptPrefix", "Customer receipts"],
    ["supplierPaymentPrefix", "Supplier payments"],
    ["adjustmentPrefix", "Stock adjustments"],
  ] as const;
  return (
    <SettingCard
      title="Document numbering"
      description="Prefixes for document numbers. Numbers are never reused. Changes affect new documents only."
      readOnly={readOnly}
      submitting={form.formState.isSubmitting}
      dirty={form.formState.isDirty}
      onSubmit={onSubmit}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(([name, label]) => (
          <TextField key={name} control={c} name={name} label={label} />
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField control={c} name="padding" label="Number of digits" type="number" inputMode="numeric" />
        <SwitchField control={c} name="yearlyReset" label="Restart numbering each year" description="Adds the year, e.g. INV-2026-000001." />
      </div>
      <p className="text-sm text-muted-foreground">
        Example: <span className="font-mono">{formatDocumentNumber(
            String(watched.salePrefix || "INV").toUpperCase(),
            watched.yearlyReset ? String(currentYear) : null,
            1,
            Number(watched.padding) || 6,
          )}</span>
      </p>
    </SettingCard>
  );
}

export function SalesRulesForm({ value, readOnly }: FormProps<"sales">) {
  const { form, onSubmit } = useSettingForm("sales", value);
  return (
    <SettingCard
      title="Sales & credit"
      description="Limits applied at the point of sale and to selling on account."
      readOnly={readOnly}
      submitting={form.formState.isSubmitting}
      dirty={form.formState.isDirty}
      onSubmit={onSubmit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="maxDiscountPercent"
          label="Maximum discount without approval (%)"
          type="number"
          inputMode="decimal"
          description="Larger discounts need a manager or owner."
        />
        <TextField
          control={form.control}
          name="defaultCreditDays"
          label="Default credit period (days)"
          type="number"
          inputMode="numeric"
          description="Used for invoice due dates when a customer has no own period."
        />
        <TextField
          control={form.control}
          name="returnWindowDays"
          label="Return period (days)"
          type="number"
          inputMode="numeric"
          description="Customer returns are accepted this many days after the sale. 0 = no limit. Managers can still take later returns."
        />
      </div>
      <SwitchField
        control={form.control}
        name="blockCreditWhenOverdue"
        label="Hold credit for customers with overdue invoices"
        description="On: a customer who is late paying can't buy on account until they pay, unless a manager allows it at the till."
      />
    </SettingCard>
  );
}

export function TaxSettingsForm({ value, readOnly }: FormProps<"tax">) {
  const { form, onSubmit } = useSettingForm("tax", value);
  const enabled = form.watch("enabled");
  return (
    <SettingCard
      title="Sales tax"
      description="How tax (e.g. VAT) is charged at the till. Changes apply to new sales only; past invoices keep the tax they were charged."
      readOnly={readOnly}
      submitting={form.formState.isSubmitting}
      dirty={form.formState.isDirty}
      onSubmit={onSubmit}
    >
      <SwitchField
        control={form.control}
        name="enabled"
        label="Charge sales tax"
        description="Off: no tax is charged or shown. On: each product is taxed at its own rate, or the default rate below."
      />
      <SwitchField
        control={form.control}
        name="pricesIncludeTax"
        label="Selling prices include tax"
        description={
          enabled
            ? "On: the shelf price is what the customer pays and the tax is worked out of it. Off: tax is added on top of the price at the till."
            : "Used once tax is switched on."
        }
      />
      <TextField control={form.control} name="registrationNumber" label="Tax registration number (optional)" description="Printed on tax invoices and receipts." />
    </SettingCard>
  );
}

export function InventoryRulesForm({ value, readOnly }: FormProps<"inventory">) {
  const { form, onSubmit } = useSettingForm("inventory", value);
  return (
    <SettingCard
      title="Inventory"
      description="Defaults for new products."
      readOnly={readOnly}
      submitting={form.formState.isSubmitting}
      dirty={form.formState.isDirty}
      onSubmit={onSubmit}
    >
      <TextField
        control={form.control}
        name="defaultReorderLevel"
        label="Default reorder level"
        type="number"
        inputMode="numeric"
        description="A product is 'low stock' at or below this quantity, unless it has its own level."
      />
    </SettingCard>
  );
}
