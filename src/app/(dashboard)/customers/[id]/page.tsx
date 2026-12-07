import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { ActiveBadge } from "@/components/shared/status-badge";
import { EditCustomerButton } from "@/components/parties/party-dialogs";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { getCustomer } from "@/services/customer.service";
import { getAllSettings } from "@/services/settings.service";

export const metadata: Metadata = { title: "Customer" };

export default async function CustomerPage({ params }: PageProps<"/customers/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "customers.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [customer, settings] = await Promise.all([
    getCustomer(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getAllSettings(),
  ]);
  const { timezone, currency } = settings.localization;

  return (
    <>
      <PageHeader
        title={customer.name}
        description={customer.code}
        actions={
          can(user, "customers.manage") ? (
            <EditCustomerButton
              customer={{
                id: customer.id,
                name: customer.name,
                phone: customer.phone,
                email: customer.email,
                address: customer.address,
                creditLimit: customer.creditLimit?.toFixed(2) ?? null,
                creditDays: customer.creditDays,
                notes: customer.notes,
                isActive: customer.isActive,
              }}
            />
          ) : undefined
        }
      />
      <Card>
        <CardContent>
          <DetailList
            items={[
              { label: "Code", value: <span className="font-mono">{customer.code}</span> },
              { label: "Status", value: <ActiveBadge active={customer.isActive} /> },
              { label: "Phone", value: customer.phone && <a href={`tel:${customer.phone}`} className="underline">{customer.phone}</a> },
              { label: "Email", value: customer.email && <a href={`mailto:${customer.email}`} className="underline">{customer.email}</a> },
              { label: "Credit limit", value: customer.creditLimit ? formatMoney(customer.creditLimit, currency) : "No credit allowed" },
              {
                label: "Credit days",
                value: customer.creditDays != null ? `${customer.creditDays} days` : `Shop default (${settings.sales.defaultCreditDays} days)`,
              },
              { label: "Address", value: customer.address && <span className="whitespace-pre-line">{customer.address}</span> },
              { label: "Notes", value: customer.notes && <span className="whitespace-pre-line">{customer.notes}</span> },
              {
                label: "Added",
                value: `${formatDateTime(customer.createdAt, timezone)}${customer.createdBy ? ` by ${customer.createdBy.fullName}` : ""}`,
              },
            ]}
          />
          <p className="mt-6 text-sm text-muted-foreground">Sales history, balance and statement appear here once sales and credit are set up.</p>
        </CardContent>
      </Card>
    </>
  );
}
