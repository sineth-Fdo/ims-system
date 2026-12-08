import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied, EmptyState } from "@/components/shared/states";
import { SalesReturnForm } from "@/components/sales/sales-return-form";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateTime } from "@/lib/dates";
import { dec } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { getReturnableSale } from "@/services/sales-return.service";
import { getStockLocations } from "@/services/inventory.service";
import { listPaymentMethods } from "@/services/payment-method.service";
import { getSetting } from "@/services/settings.service";

export const metadata: Metadata = { title: "Customer return" };

export default async function SaleReturnPage({ params }: PageProps<"/sales/[id]/return">) {
  const user = await requirePageUser();
  if (!can(user, "returns.sales")) return <AccessDenied message="You need the 'process customer returns' permission." />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const sale = await getReturnableSale(user, id.data).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  if (sale.status !== "COMPLETED") redirect(`/sales/${sale.id}`);
  const [methods, locations, localization] = await Promise.all([listPaymentMethods(user), getStockLocations(), getSetting("localization")]);
  const back = (
    <Button variant="outline" asChild>
      <Link href={`/sales/${sale.id}`}>Back to the sale</Link>
    </Button>
  );

  return (
    <>
      <PageHeader
        title={`Return goods from ${sale.invoiceNumber}`}
        description={`${sale.customerName ?? "Walk-in customer"} · sold ${formatDateTime(sale.soldAt, localization.timezone)}. Puts the goods back into stock and refunds the customer.`}
      />
      {!sale.lines.some((l) => dec(l.remaining).gt(0)) ? (
        <EmptyState title="Everything has been returned" description="All goods on this sale have already come back." action={back} />
      ) : !sale.windowOpen && !sale.mayOverrideWindow ? (
        <EmptyState
          title="The return period has passed"
          description={`Returns are accepted within ${sale.windowDays} days of the sale. Ask a manager: they can still take this return.`}
          action={back}
        />
      ) : (
        <>
          {!sale.windowOpen && (
            <div className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              This sale is older than the {sale.windowDays}-day return period. You can still take the return as a manager; it is recorded in the audit log.
            </div>
          )}
          <SalesReturnForm
            sale={sale}
            paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
            locationNames={{ SELLABLE: locations.main.name, DAMAGED: locations.damaged.name }}
            currency={localization.currency}
          />
        </>
      )}
    </>
  );
}
