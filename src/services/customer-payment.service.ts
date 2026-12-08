import "server-only";
import { prisma, type Db, type TxClient } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { withDbRetry } from "@/lib/db-errors";
import { BusinessRuleError, ConflictError, NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { dec, formatAmount, minDecimal, type Decimal } from "@/lib/money";
import { localDateString, parseDateOnly, toDateOnly } from "@/lib/dates";
import { normalizePhone, searchTokens } from "@/lib/catalog/normalize";
import { creditDueDate } from "@/lib/sales/credit";
import { saleDue, salePaymentStatus } from "@/lib/sales/totals";
import type { ReasonInput } from "@/lib/validations/common";
import type { CustomerOpeningBalanceInput, CustomerPaymentInput, CustomerPaymentListQuery } from "@/lib/validations/credit";
import { lockCustomer, postCustomerEntry } from "@/repositories/customer-ledger.repository";
import { recordAudit } from "./audit.service";
import { nextDocumentNumber } from "./document-number.service";
import { getAllSettings, getSetting } from "./settings.service";
import { activePaymentMethod } from "./supplier-payment.service";

/**
 * Customer payments and opening balances (BUSINESS_RULES CRD-04, CRD-07, CRD-09).
 *
 * A payment (RCP-…) pays one or more open invoices: credit sales and/or the customer's opening
 * balance. The user can split it by hand; otherwise it goes to the oldest invoices first (the
 * opening balance, then sales in the order they were made). Taking more than is owed is refused:
 * every payment is fully allocated, so the shop never holds loose customer deposits it has to
 * track (a change from the original CRD-04, which allowed a credit balance).
 *
 * A payment is never edited or deleted. A mistake or a bounced cheque is voided (needs
 * customer_payments.void): the payment stays on record as VOIDED, a PAYMENT_VOID row restores the
 * balance and the invoices are owed again.
 *
 * Locks: customer → the invoices being paid (sale rows, opening balance), always in that order.
 */

type OpenInvoice = {
  kind: "sale" | "opening";
  id: string;
  number: string;
  /** Sale or as-of date (shop calendar). */
  date: string;
  dueDate: string | null;
  total: string;
  amountDue: string;
};

const fieldError = (code: string, field: string, message: string) => new BusinessRuleError(code, message, { fieldErrors: { [field]: [message] } });

const TX_OPTIONS = { maxWait: 5_000, timeout: 30_000 };

/**
 * A customer's invoices that still have something to pay, oldest first: the opening balance, then
 * sales by date. With `lock`, the rows are locked for the transaction (in id order).
 */
async function openInvoices(db: Db, customerId: string, lock: boolean, timeZone: string): Promise<OpenInvoice[]> {
  const lockSql = lock ? Prisma.sql`FOR UPDATE` : Prisma.empty;
  const [opening, sales] = await Promise.all([
    db.$queryRaw<{ id: string; amount: string; paidAmount: string; asOfDate: Date; dueDate: Date; createdAt: Date }[]>`
      SELECT id::text AS id, amount::text AS amount, paid_amount::text AS "paidAmount", as_of_date AS "asOfDate", due_date AS "dueDate", created_at AS "createdAt"
        FROM customer_opening_balance
       WHERE customer_id = ${customerId}::uuid AND voided_at IS NULL AND paid_amount < amount
       ORDER BY id ${lockSql}`,
    db.$queryRaw<
      { id: string; invoiceNumber: string; grandTotal: string; paidAmount: string; returnedAmount: string; refundedAmount: string; soldAt: Date; dueDate: Date | null }[]
    >`
      SELECT id::text AS id, invoice_number AS "invoiceNumber", grand_total::text AS "grandTotal", paid_amount::text AS "paidAmount",
             returned_amount::text AS "returnedAmount", refunded_amount::text AS "refundedAmount", sold_at AS "soldAt", due_date AS "dueDate"
        FROM sale
       WHERE customer_id = ${customerId}::uuid AND status = 'COMPLETED' AND payment_status <> 'PAID'
       ORDER BY id ${lockSql}`,
  ]);
  const invoices: (OpenInvoice & { sortKey: string })[] = [
    ...opening.map((o) => ({
      kind: "opening" as const,
      id: o.id,
      number: "Opening balance",
      date: toDateOnly(o.asOfDate),
      dueDate: toDateOnly(o.dueDate),
      total: dec(o.amount).toFixed(2),
      amountDue: dec(o.amount).minus(dec(o.paidAmount)).toFixed(2),
      sortKey: `0 ${o.createdAt.toISOString()}`,
    })),
    ...sales.map((s) => ({
      kind: "sale" as const,
      id: s.id,
      number: s.invoiceNumber,
      date: localDateString(s.soldAt, timeZone),
      dueDate: s.dueDate ? toDateOnly(s.dueDate) : null,
      total: dec(s.grandTotal).toFixed(2),
      amountDue: saleDue(s).toFixed(2),
      sortKey: `1 ${s.soldAt.toISOString()} ${s.invoiceNumber}`,
    })),
  ];
  return invoices
    .filter((d) => dec(d.amountDue).gt(0))
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    .map(({ sortKey, ...d }) => (void sortKey, d));
}

type Allocation = { saleId: string | null; openingBalanceId: string | null; amount: Decimal };

/** Oldest invoices first, until the amount is used up (CRD-04). */
export function allocateOldestFirst(amount: Decimal, invoices: Pick<OpenInvoice, "kind" | "id" | "amountDue">[]): Allocation[] {
  const out: Allocation[] = [];
  let left = amount;
  for (const inv of invoices) {
    if (left.lte(0)) break;
    const take = minDecimal(left, inv.amountDue);
    out.push({ saleId: inv.kind === "sale" ? inv.id : null, openingBalanceId: inv.kind === "opening" ? inv.id : null, amount: take });
    left = left.minus(take);
  }
  return out;
}

/** Add (or with a negative amount, remove) a paid amount on an invoice and keep its status in step. */
async function applyToInvoice(tx: TxClient, allocation: { saleId: string | null; openingBalanceId: string | null }, amount: Decimal) {
  if (allocation.saleId) {
    const s = await tx.sale.findUniqueOrThrow({
      where: { id: allocation.saleId },
      select: { grandTotal: true, paidAmount: true, returnedAmount: true, refundedAmount: true },
    });
    const paidAmount = dec(s.paidAmount).plus(amount);
    await tx.sale.update({
      where: { id: allocation.saleId },
      data: { paidAmount: paidAmount.toFixed(2), paymentStatus: salePaymentStatus({ ...s, paidAmount }) },
    });
  } else if (allocation.openingBalanceId) {
    const o = await tx.customerOpeningBalance.findUniqueOrThrow({ where: { id: allocation.openingBalanceId }, select: { paidAmount: true } });
    await tx.customerOpeningBalance.update({ where: { id: allocation.openingBalanceId }, data: { paidAmount: dec(o.paidAmount).plus(amount).toFixed(2) } });
  }
}

export type SavedCustomerPayment = { id: string; receiptNumber: string; replayed: boolean };

export async function recordCustomerPayment(ctx: ServiceContext, input: CustomerPaymentInput): Promise<SavedCustomerPayment> {
  requirePermission(ctx.user, "customer_payments.manage");
  const replay = await findByIdempotencyKey(ctx, input.idempotencyKey);
  if (replay) return replay;
  await consumeRateLimit(`sale:${ctx.user.id}`, RATE_LIMITS.salesDocuments);
  const localization = await getSetting("localization");
  if (input.receivedOn > localDateString(new Date(), localization.timezone)) {
    throw fieldError("DATE_IN_FUTURE", "receivedOn", "The payment date can't be in the future.");
  }
  const amount = dec(input.amount);

  try {
    return await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 0))`;
        const again = await findByIdempotencyKey(ctx, input.idempotencyKey, tx);
        if (again) return again;

        const customer = await lockCustomer(tx, input.customerId);
        if (!customer) throw fieldError("CUSTOMER_NOT_FOUND", "customerId", "This customer no longer exists.");
        const method = await activePaymentMethod(tx, input.paymentMethodId, "paymentMethodId");
        const invoices = await openInvoices(tx, customer.id, true, localization.timezone);
        const totalDue = invoices.reduce((s, d) => s.plus(dec(d.amountDue)), dec(0));
        if (totalDue.lte(0)) throw fieldError("NOTHING_OWED", "amount", `${customer.name} doesn't owe anything right now.`);

        let allocations: Allocation[];
        if (input.allocations.some((a) => dec(a.amount).gt(0))) {
          const byKey = new Map(invoices.map((d) => [`${d.kind}:${d.id}`, d]));
          allocations = input.allocations.flatMap((a, i) => {
            const amountHere = dec(a.amount);
            if (amountHere.lte(0)) return [];
            const inv = byKey.get(a.saleId ? `sale:${a.saleId}` : `opening:${a.openingBalanceId}`);
            if (!inv) throw fieldError("ALLOCATION_INVALID", `allocations.${i}.amount`, "This invoice is not open for payment (already paid, or not this customer's).");
            if (amountHere.gt(dec(inv.amountDue))) {
              throw fieldError("OVERPAYMENT", `allocations.${i}.amount`, `Only ${formatAmount(inv.amountDue)} is still owed on ${inv.number}.`);
            }
            return [{ saleId: a.saleId, openingBalanceId: a.openingBalanceId, amount: amountHere }];
          });
          const allocated = allocations.reduce((s, a) => s.plus(a.amount), dec(0));
          if (!allocated.eq(amount)) {
            throw fieldError("ALLOCATION_MISMATCH", "amount", `The amounts against each invoice add up to ${formatAmount(allocated)}, not ${formatAmount(amount)}.`);
          }
        } else {
          if (amount.gt(totalDue)) {
            throw fieldError("OVERPAYMENT", "amount", `${customer.name} owes ${formatAmount(totalDue)}. A payment can't be more than that.`);
          }
          allocations = allocateOldestFirst(amount, invoices);
        }

        const receiptNumber = await nextDocumentNumber(tx, "CUSTOMER_RECEIPT");
        const payment = await tx.customerPayment.create({
          data: {
            receiptNumber,
            customerId: customer.id,
            amount: amount.toFixed(2),
            paymentMethodId: method.id,
            receivedOn: parseDateOnly(input.receivedOn),
            reference: input.reference,
            notes: input.notes,
            idempotencyKey: input.idempotencyKey,
            createdById: ctx.user.id,
            allocations: { create: allocations.map((a) => ({ saleId: a.saleId, openingBalanceId: a.openingBalanceId, amount: a.amount.toFixed(2) })) },
          },
          select: { id: true, receiptNumber: true },
        });
        await postCustomerEntry(tx, {
          customerId: customer.id,
          type: "PAYMENT",
          amount,
          source: { customerPaymentId: payment.id },
          description: `Payment ${receiptNumber} (${method.name}${input.reference ? `, ref ${input.reference}` : ""})`,
          createdById: ctx.user.id,
        });
        for (const a of allocations) await applyToInvoice(tx, a, a.amount);

        await recordAudit(tx, ctx, {
          action: "customer_payment.recorded",
          entityType: "CustomerPayment",
          entityId: payment.id,
          changes: { receiptNumber, customerId: customer.id, amount: amount.toFixed(2), method: method.name, invoices: allocations.length },
        });
        return { ...payment, replayed: false };
      }, TX_OPTIONS),
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const winner = await findByIdempotencyKey(ctx, input.idempotencyKey);
      if (winner) return winner;
    }
    throw error;
  }
}

export async function voidCustomerPayment(ctx: ServiceContext, id: string, input: ReasonInput): Promise<SavedCustomerPayment> {
  requirePermission(ctx.user, "customer_payments.void");
  const head = await prisma.customerPayment.findUnique({ where: { id }, select: { customerId: true } });
  if (!head) throw new NotFoundError("Payment");
  return withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      await lockCustomer(tx, head.customerId);
      const [payment] = await tx.$queryRaw<{ receiptNumber: string; status: string; amount: string }[]>`
        SELECT receipt_number AS "receiptNumber", status::text AS status, amount::text AS amount
          FROM customer_payment WHERE id = ${id}::uuid FOR UPDATE`;
      if (payment.status === "VOIDED") return { id, receiptNumber: payment.receiptNumber, replayed: true };

      const allocations = await tx.customerPaymentAllocation.findMany({ where: { paymentId: id }, orderBy: { id: "asc" } });
      // Lock the invoices in id order (the order every payment locks them in).
      const saleIds = allocations.flatMap((a) => (a.saleId ? [a.saleId] : [])).sort();
      if (saleIds.length) await tx.$queryRaw`SELECT id FROM sale WHERE id = ANY(${saleIds}::uuid[]) ORDER BY id FOR UPDATE`;

      await tx.customerPayment.update({ where: { id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: ctx.user.id, voidReason: input.reason } });
      await postCustomerEntry(tx, {
        customerId: head.customerId,
        type: "PAYMENT_VOID",
        amount: payment.amount,
        source: { customerPaymentId: id },
        description: `Payment ${payment.receiptNumber} voided: ${input.reason}`,
        createdById: ctx.user.id,
      });
      for (const a of allocations) await applyToInvoice(tx, a, dec(a.amount).negated());

      await recordAudit(tx, ctx, {
        action: "customer_payment.voided",
        entityType: "CustomerPayment",
        entityId: id,
        changes: { receiptNumber: payment.receiptNumber, amount: payment.amount, reason: input.reason },
      });
      return { id, receiptNumber: payment.receiptNumber, replayed: false };
    }, TX_OPTIONS),
  );
}

async function findByIdempotencyKey(ctx: ServiceContext, key: string, db: Db = prisma): Promise<SavedCustomerPayment | null> {
  const existing = await db.customerPayment.findUnique({ where: { idempotencyKey: key }, select: { id: true, receiptNumber: true, createdById: true } });
  if (!existing) return null;
  if (existing.createdById !== ctx.user.id) throw new ConflictError("This form was already submitted by another user. Reload the page.");
  return { id: existing.id, receiptNumber: existing.receiptNumber, replayed: true };
}

// ── Opening balances ────────────────────────────────────────────────────────

/**
 * CRD-09: what the customer already owed before the shop used the system. Creating debt on an
 * account is sensitive, so it needs credit.adjust. Due on the given date, or as of date + the
 * customer's credit days.
 */
export async function createCustomerOpeningBalance(ctx: ServiceContext, customerId: string, input: CustomerOpeningBalanceInput) {
  requirePermission(ctx.user, "credit.adjust");
  const settings = await getAllSettings();
  if (input.asOfDate > localDateString(new Date(), settings.localization.timezone)) {
    throw fieldError("DATE_IN_FUTURE", "asOfDate", "The date can't be in the future.");
  }
  return prisma.$transaction(async (tx) => {
    const customer = await lockCustomer(tx, customerId);
    if (!customer) throw new NotFoundError("Customer");
    const existing = await tx.customerOpeningBalance.findFirst({ where: { customerId, voidedAt: null }, select: { id: true } });
    if (existing) {
      throw new BusinessRuleError("OPENING_BALANCE_EXISTS", `${customer.name} already has an opening balance. Void it first if it is wrong.`);
    }
    const dueDate = input.dueDate ?? creditDueDate(input.asOfDate, customer.creditDays, settings.sales.defaultCreditDays);
    const created = await tx.customerOpeningBalance.create({
      data: {
        customerId,
        amount: input.amount,
        asOfDate: parseDateOnly(input.asOfDate),
        dueDate: parseDateOnly(dueDate),
        notes: input.notes,
        createdById: ctx.user.id,
      },
      select: { id: true },
    });
    await postCustomerEntry(tx, {
      customerId,
      type: "OPENING_BALANCE",
      amount: input.amount,
      source: { openingBalanceId: created.id },
      description: `Opening balance as of ${input.asOfDate}, due ${dueDate}`,
      createdById: ctx.user.id,
    });
    await recordAudit(tx, ctx, {
      action: "customer.opening_balance_set",
      entityType: "Customer",
      entityId: customerId,
      changes: { amount: input.amount, asOfDate: input.asOfDate, dueDate },
    });
    return created;
  });
}

/** Only while nothing has been paid against it (void the payments first). */
export async function voidCustomerOpeningBalance(ctx: ServiceContext, id: string, input: ReasonInput) {
  requirePermission(ctx.user, "credit.adjust");
  const head = await prisma.customerOpeningBalance.findUnique({ where: { id }, select: { customerId: true } });
  if (!head) throw new NotFoundError("Opening balance");
  return prisma.$transaction(async (tx) => {
    await lockCustomer(tx, head.customerId);
    const row = await tx.customerOpeningBalance.findUniqueOrThrow({ where: { id } });
    if (row.voidedAt) return { id };
    if (dec(row.paidAmount).gt(0)) {
      throw new BusinessRuleError("OPENING_BALANCE_PAID", "Payments have been made against this opening balance. Void those payments first.");
    }
    await tx.customerOpeningBalance.update({ where: { id }, data: { voidedAt: new Date(), voidedById: ctx.user.id, voidReason: input.reason } });
    await postCustomerEntry(tx, {
      customerId: row.customerId,
      type: "OPENING_BALANCE_VOID",
      amount: row.amount,
      source: { openingBalanceId: id },
      description: `Opening balance voided: ${input.reason}`,
      createdById: ctx.user.id,
    });
    await recordAudit(tx, ctx, {
      action: "customer.opening_balance_voided",
      entityType: "Customer",
      entityId: row.customerId,
      changes: { amount: row.amount.toString(), reason: input.reason },
    });
    return { id };
  });
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** Invoices still to be paid, for the payment form and the account tab. */
export async function getCustomerOpenInvoices(user: PermissionSubject, customerId: string) {
  requirePermission(user, "customers.view");
  const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, code: true, name: true, phone: true } });
  if (!customer) throw new NotFoundError("Customer");
  const localization = await getSetting("localization");
  const invoices = await openInvoices(prisma, customerId, false, localization.timezone);
  return { customer, invoices, totalDue: invoices.reduce((s, d) => s.plus(dec(d.amountDue)), dec(0)).toFixed(2) };
}
export type CustomerOpenInvoices = Awaited<ReturnType<typeof getCustomerOpenInvoices>>;

export async function listCustomerPayments(user: PermissionSubject, query: CustomerPaymentListQuery) {
  requirePermission(user, "customers.view");
  const and: Prisma.CustomerPaymentWhereInput[] = [];
  if (query.customerId) and.push({ customerId: query.customerId });
  if (query.status) and.push({ status: query.status });
  if (query.from) and.push({ receivedOn: { gte: parseDateOnly(query.from) } });
  if (query.to) and.push({ receivedOn: { lte: parseDateOnly(query.to) } });
  for (const token of searchTokens(query.q)) {
    const phone = normalizePhone(token);
    and.push({
      OR: [
        { receiptNumber: { contains: token.toUpperCase() } },
        { reference: { contains: token, mode: "insensitive" } },
        { customer: { name: { contains: token, mode: "insensitive" } } },
        { customer: { code: { contains: token, mode: "insensitive" } } },
        ...(phone ? [{ customer: { phone: { contains: phone } } }] : []),
      ],
    });
  }
  const where: Prisma.CustomerPaymentWhereInput = { AND: and };
  const [rows, total, sum] = await Promise.all([
    prisma.customerPayment.findMany({
      where,
      select: {
        id: true,
        receiptNumber: true,
        amount: true,
        receivedOn: true,
        reference: true,
        status: true,
        createdAt: true,
        customer: { select: { id: true, name: true } },
        paymentMethod: { select: { name: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: [{ createdAt: "desc" }, { receiptNumber: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.customerPayment.count({ where }),
    prisma.customerPayment.aggregate({ where: { AND: [where, { status: "POSTED" }] }, _sum: { amount: true } }),
  ]);
  return { rows, total, page: query.page, pageSize: query.pageSize, received: dec(sum._sum.amount ?? 0).toFixed(2) };
}
export type CustomerPaymentListRow = Awaited<ReturnType<typeof listCustomerPayments>>["rows"][number];

export async function getCustomerPayment(user: PermissionSubject, id: string) {
  requirePermission(user, "customers.view");
  const payment = await prisma.customerPayment.findUnique({
    where: { id },
    include: {
      customer: { select: { id: true, code: true, name: true, phone: true, address: true } },
      paymentMethod: { select: { name: true } },
      createdBy: { select: { fullName: true } },
      voidedBy: { select: { fullName: true } },
      allocations: {
        orderBy: { id: "asc" },
        include: {
          sale: { select: { id: true, invoiceNumber: true, soldAt: true, grandTotal: true, dueDate: true } },
          openingBalance: { select: { id: true, asOfDate: true, amount: true } },
        },
      },
    },
  });
  if (!payment) throw new NotFoundError("Payment");
  const { idempotencyKey: _key, ...rest } = payment;
  void _key;
  return rest;
}
export type CustomerPaymentDetail = Awaited<ReturnType<typeof getCustomerPayment>>;
