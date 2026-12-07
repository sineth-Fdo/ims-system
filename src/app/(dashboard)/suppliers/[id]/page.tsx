import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { DetailList } from "@/components/shared/detail-list";
import { ActiveBadge } from "@/components/shared/status-badge";
import { EditSupplierButton } from "@/components/parties/party-dialogs";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateTime } from "@/lib/dates";
import { uuid } from "@/lib/validations/common";
import { getSupplier } from "@/services/supplier.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Supplier" };

export default async function SupplierPage({ params }: PageProps<"/suppliers/[id]">) {
  const user = await requirePageUser();
  if (!can(user, "suppliers.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const [supplier, localization] = await Promise.all([
    getSupplier(user, id.data).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    getSetting("localization"),
  ]);

  return (
    <>
      <PageHeader
        title={supplier.name}
        description={supplier.code}
        actions={
          can(user, "suppliers.manage") ? (
            <EditSupplierButton
              supplier={{
                id: supplier.id,
                name: supplier.name,
                contactPerson: supplier.contactPerson,
                phone: supplier.phone,
                email: supplier.email,
                address: supplier.address,
                paymentTermsDays: supplier.paymentTermsDays,
                notes: supplier.notes,
                isActive: supplier.isActive,
              }}
            />
          ) : undefined
        }
      />
      <Card>
        <CardContent>
          <DetailList
            items={[
              { label: "Code", value: <span className="font-mono">{supplier.code}</span> },
              { label: "Status", value: <ActiveBadge active={supplier.isActive} /> },
              { label: "Contact person", value: supplier.contactPerson },
              { label: "Phone", value: supplier.phone && <a href={`tel:${supplier.phone}`} className="underline">{supplier.phone}</a> },
              { label: "Email", value: supplier.email && <a href={`mailto:${supplier.email}`} className="underline">{supplier.email}</a> },
              { label: "Payment terms", value: supplier.paymentTermsDays != null ? `${supplier.paymentTermsDays} days` : null },
              { label: "Address", value: supplier.address && <span className="whitespace-pre-line">{supplier.address}</span> },
              { label: "Notes", value: supplier.notes && <span className="whitespace-pre-line">{supplier.notes}</span> },
              {
                label: "Added",
                value: `${formatDateTime(supplier.createdAt, localization.timezone)}${supplier.createdBy ? ` by ${supplier.createdBy.fullName}` : ""}`,
              },
            ]}
          />
          <p className="mt-6 text-sm text-muted-foreground">Purchases, payments and the amount owed appear here once purchasing is set up.</p>
        </CardContent>
      </Card>
    </>
  );
}
