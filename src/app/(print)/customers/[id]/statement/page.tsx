import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shared/states";
import { PrintButton } from "@/components/shared/print-button";
import { CustomerStatementTable } from "@/components/sales/customer-statement-table";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { NotFoundError } from "@/lib/errors";
import { formatDateOnly, formatDateTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { uuid } from "@/lib/validations/common";
import { customerStatementQuery } from "@/lib/validations/credit";
import { getCustomerAccount, getCustomerStatement } from "@/services/customer-account.service";
import { getAllSettings } from "@/services/settings.service";

export const metadata: Metadata = { title: "Statement of account" };

/** A4 statement of account to hand or send to the customer (CRD-06). ?from=&to= as on the account tab. */
export default async function CustomerStatementPrintPage({ params, searchParams }: PageProps<"/customers/[id]/statement">) {
  const user = await requirePageUser();
  if (!can(user, "customers.view")) return <AccessDenied />;
  const id = uuid.safeParse((await params).id);
  if (!id.success) notFound();
  const parsed = customerStatementQuery.safeParse(await searchParams);
  const notFoundToPage = (e: unknown) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  };
  const [statement, account, settings] = await Promise.all([
    getCustomerStatement(user, id.data, parsed.success ? parsed.data : {}).catch(notFoundToPage),
    getCustomerAccount(user, id.data).catch(notFoundToPage),
    getAllSettings(),
  ]);
  const shop = settings["shop.profile"];
  const tz = settings.localization.timezone;
  const money = (v: string) => formatMoney(v, settings.localization.currency);

  return (
    <article className="space-y-6 text-sm">
      <div className="flex justify-end print:hidden">
        <PrintButton />
      </div>
      <header className="flex items-start justify-between gap-6 border-b pb-4">
        <div>
          <p className="text-lg font-semibold">{shop.name}</p>
          {shop.address && <p className="whitespace-pre-line">{shop.address}</p>}
          <p>{[shop.phone, shop.email].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="text-right">
          <h1 className="text-xl font-semibold uppercase">Statement of account</h1>
          <p>
            {formatDateOnly(statement.from)} – {formatDateOnly(statement.to)}
          </p>
          <p className="text-xs text-neutral-500">Printed {formatDateTime(new Date(), tz)}</p>
        </div>
      </header>
      <section className="grid grid-cols-2 gap-6">
        <div>
          <p className="text-xs font-semibold uppercase text-neutral-500">Customer</p>
          <p className="font-medium">{statement.customer.name}</p>
          <p className="font-mono text-xs">{statement.customer.code}</p>
          {statement.customer.address && <p className="whitespace-pre-line">{statement.customer.address}</p>}
          {statement.customer.phone && <p>{statement.customer.phone}</p>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 self-start">
          <dt className="text-neutral-500">Balance owed today</dt>
          <dd className="font-semibold tabular-nums">{money(account.balance)}</dd>
          <dt className="text-neutral-500">Of which overdue</dt>
          <dd className="tabular-nums">{money(account.overdueAmount)}</dd>
          {account.creditLimit && (
            <>
              <dt className="text-neutral-500">Credit limit</dt>
              <dd className="tabular-nums">{money(account.creditLimit)}</dd>
            </>
          )}
          <dt className="text-neutral-500">Payment terms</dt>
          <dd>{account.creditDays} days</dd>
        </dl>
      </section>
      <CustomerStatementTable statement={statement} timeZone={tz} print />
      {statement.truncated && <p className="text-xs">Only the first entries of this period are listed; the totals include all of them.</p>}
      <footer className="border-t pt-3 text-center text-xs text-neutral-600">
        Please check this statement and tell us of any difference. {shop.phone ? `Questions: ${shop.phone}.` : ""}
      </footer>
    </article>
  );
}
