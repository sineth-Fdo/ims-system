import "server-only";
import { randomUUID } from "node:crypto";
import { prisma, type Db, type TxClient } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { withDbRetry } from "@/lib/db-errors";
import { BusinessRuleError, ConflictError, NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { dec, formatAmount, minDecimal, type Decimal } from "@/lib/money";
import { localDateString, parseDateOnly, toDateOnly } from "@/lib/dates";
import { searchTokens } from "@/lib/catalog/normalize";
import { purchaseDue, purchasePaymentStatus } from "@/lib/purchases/totals";
import type { OpeningBalanceInput, ReasonInput, SupplierPaymentInput, SupplierPaymentListQuery } from "@/lib/validations/purchases";
import { lockSupplier, postSupplierEntry } from "@/repositories/supplier-ledger.repository";
import { recordAudit } from "./audit.service";
import { nextDocumentNumber } from "./document-number.service";
import { getSetting } from "./settings.service";

/**
 * Supplier payments and opening balances (BUSINESS_RULES PUR-07, PUR-08, PUR-09).
 *
 * A payment (SP-…) pays one or more bills: received purchases and/or the supplier's opening
 * balance. The user can split it by hand; otherwise it goes to the oldest bills first (the opening
 * balance, then purchases in the order they were received). Paying more than is owed is rejected:
 * every payment is fully allocated, so there are no loose advances to keep track of.
 *
 * A payment is never edited or deleted. A mistake is voided: the payment stays on record as
 * VOIDED, a PAYMENT_VOID row restores the supplier balance and the bills become unpaid again.
 */

type OpenDocument = {
  kind: "purchase" | "opening";
  id: string;
  number: string;
  date: string;
  dueDate: string | null;
  total: string;
  amountDue: string;
};

const fieldError = (code: string, field: string, message: string) => new BusinessRuleError(code, message, { fieldErrors: { [field]: [message] } });

const TX_OPTIONS = { maxWait: 5_000, timeout: 30_000 };

export async function activePaymentMethod(db: Db, id: string, field: string) {
  const method = await db.paymentMethod.findUnique({ where: { id }, select: { id: true, name: true, isActive: true } });
  if (!method || !method.isActive) throw fieldError("PAYMENT_METHOD_INACTIVE", field, "Choose an active payment method.");
  return method;
}

/**
 * Bills of a supplier that still have something to pay, oldest first: the opening balance, then
 * received purchases by receipt date. With `lock`, the rows are locked for the transaction.
 */
async function openDocuments(db: Db, supplierId: string, lock: boolean, timeZone: string): Promise<OpenDocument[]> {
  const lockSql = lock ? Prisma.sql`FOR UPDATE` : Prisma.empty;
  const [opening, purchases] = await Promise.all([
    db.$queryRaw<{ id: string; amount: string; paidAmount: string; asOfDate: Date; createdAt: Date }[]>`
      SELECT id::text AS id, amount::text AS amount, paid_amount::text AS "paidAmount", as_of_date AS "asOfDate", created_at AS "createdAt"
        FROM supplier_opening_balance
       WHERE supplier_id = ${supplierId}::uuid AND voided_at IS NULL AND paid_amount < amount
       ORDER BY id ${lockSql}`,
    db.$queryRaw<
      { id: string; purchaseNumber: string; grandTotal: string; paidAmount: string; returnedAmount: string; refundedAmount: string; receivedAt: Date; dueDate: Date | null }[]
    >`
      SELECT id::text AS id, purchase_number AS "purchaseNumber", grand_total::text AS "grandTotal", paid_amount::text AS "paidAmount",
             returned_amount::text AS "returnedAmount", refunded_amount::text AS "refundedAmount", received_at AS "receivedAt", due_date AS "dueDate"
        FROM purchase
       WHERE supplier_id = ${supplierId}::uuid AND status = 'RECEIVED' AND payment_status <> 'PAID'
       ORDER BY id ${lockSql}`,
  ]);
  const docs: (OpenDocument & { sortKey: string })[] = [
    ...opening.map((o) => ({
      kind: "opening" as const,
      id: o.id,
      number: "Opening balance",
      date: toDateOnly(o.asOfDate),
      dueDate: null,
      total: dec(o.amount).toFixed(2),
      amountDue: dec(o.amount).minus(dec(o.paidAmount)).toFixed(2),
      sortKey: `0 ${o.createdAt.toISOString()}`,
    })),
    ...purchases.map((p) => ({
      kind: "purchase" as const,
      id: p.id,
      number: p.purchaseNumber,
      date: localDateString(p.receivedAt, timeZone),
      dueDate: p.dueDate ? toDateOnly(p.dueDate) : null,
      total: dec(p.grandTotal).toFixed(2),
      amountDue: purchaseDue(p).toFixed(2),
      sortKey: `1 ${p.receivedAt.toISOString()} ${p.purchaseNumber}`,
    })),
  ];
  return docs
    .filter((d) => dec(d.amountDue).gt(0))
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    .map(({ sortKey, ...d }) => (void sortKey, d));
}

type Allocation = { purchaseId: string | null; openingBalanceId: string | null; amount: Decimal };

/** Oldest bills first, until the amount is used up. */
function allocateOldestFirst(amount: Decimal, docs: OpenDocument[]): Allocation[] {
  const out: Allocation[] = [];
  let left = amount;
  for (const doc of docs) {
    if (left.lte(0)) break;
    const take = minDecimal(left, doc.amountDue);
    out.push({ purchaseId: doc.kind === "purchase" ? doc.id : null, openingBalanceId: doc.kind === "opening" ? doc.id : null, amount: take });
    left = left.minus(take);
  }
  return out;
}

/**
 * Write a payment, its allocations and its ledger row. The caller has locked the supplier and
 * validated the allocations, and updates the paid amounts of the bills itself.
 */
export async function insertSupplierPayment(
  tx: TxClient,
  ctx: ServiceContext,
  p: {
    supplierId: string;
    amount: Decimal;
    paymentMethodId: string;
    paidOn: string;
    reference: string | null;
    notes: string | null;
    allocations: Allocation[];
    idempotencyKey?: string;
  },
) {
  const paymentNumber = await nextDocumentNumber(tx, "SUPPLIER_PAYMENT");
  const payment = await tx.supplierPayment.create({
    data: {
      paymentNumber,
      supplierId: p.supplierId,
      amount: p.amount.toFixed(2),
      paymentMethodId: p.paymentMethodId,
      paidOn: parseDateOnly(p.paidOn),
      reference: p.reference,
      notes: p.notes,
      idempotencyKey: p.idempotencyKey ?? randomUUID(),
      createdById: ctx.user.id,
      allocations: {
        create: p.allocations.map((a) => ({ purchaseId: a.purchaseId, openingBalanceId: a.openingBalanceId, amount: a.amount.toFixed(2) })),
      },
    },
    select: { id: true, paymentNumber: true },
  });
  await postSupplierEntry(tx, {
    supplierId: p.supplierId,
    type: "PAYMENT",
    amount: p.amount,
    source: { supplierPaymentId: payment.id },
    description: `Payment ${paymentNumber}${p.reference ? ` (ref ${p.reference})` : ""}`,
    createdById: ctx.user.id,
  });
  return payment;
}

/** Add (or with a negative amount, remove) a paid amount on a bill and keep its status in step. */
async function applyToBill(tx: TxClient, allocation: { purchaseId: string | null; openingBalanceId: string | null }, amount: Decimal) {
  if (allocation.purchaseId) {
    const p = await tx.purchase.findUniqueOrThrow({
      where: { id: allocation.purchaseId },
      select: { grandTotal: true, paidAmount: true, returnedAmount: true, refundedAmount: true },
    });
    const paidAmount = dec(p.paidAmount).plus(amount);
    await tx.purchase.update({
      where: { id: allocation.purchaseId },
      data: { paidAmount: paidAmount.toFixed(2), paymentStatus: purchasePaymentStatus({ ...p, paidAmount }) },
    });
  } else if (allocation.openingBalanceId) {
    const o = await tx.supplierOpeningBalance.findUniqueOrThrow({ where: { id: allocation.openingBalanceId }, select: { paidAmount: true } });
    await tx.supplierOpeningBalance.update({ where: { id: allocation.openingBalanceId }, data: { paidAmount: dec(o.paidAmount).plus(amount).toFixed(2) } });
  }
}

export type SavedPayment = { id: string; paymentNumber: string; replayed: boolean };

export async function recordSupplierPayment(ctx: ServiceContext, input: SupplierPaymentInput): Promise<SavedPayment> {
  requirePermission(ctx.user, "supplier_payments.manage");
  const replay = await findByIdempotencyKey(ctx, input.idempotencyKey);
  if (replay) return replay;
  await consumeRateLimit(`purchase:${ctx.user.id}`, RATE_LIMITS.purchaseDocuments);
  const localization = await getSetting("localization");
  if (input.paidOn > localDateString(new Date(), localization.timezone)) {
    throw fieldError("DATE_IN_FUTURE", "paidOn", "The payment date can't be in the future.");
  }
  const amount = dec(input.amount);

  try {
    return await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 0))`;
        const again = await findByIdempotencyKey(ctx, input.idempotencyKey, tx);
        if (again) return again;

        const supplier = await lockSupplier(tx, input.supplierId);
        if (!supplier) throw fieldError("SUPPLIER_NOT_FOUND", "supplierId", "This supplier no longer exists.");
        await activePaymentMethod(tx, input.paymentMethodId, "paymentMethodId");
        const docs = await openDocuments(tx, supplier.id, true, localization.timezone);
        const totalDue = docs.reduce((s, d) => s.plus(dec(d.amountDue)), dec(0));
        if (totalDue.lte(0)) throw fieldError("NOTHING_OWED", "amount", `Nothing is owed to ${supplier.name} right now.`);

        let allocations: Allocation[];
        const requested = input.allocations.filter((a) => dec(a.amount).gt(0));
        if (requested.length) {
          const byKey = new Map(docs.map((d) => [`${d.kind}:${d.id}`, d]));
          allocations = input.allocations.flatMap((a, i) => {
            const amountHere = dec(a.amount);
            if (amountHere.lte(0)) return [];
            const doc = byKey.get(a.purchaseId ? `purchase:${a.purchaseId}` : `opening:${a.openingBalanceId}`);
            if (!doc) throw fieldError("ALLOCATION_INVALID", `allocations.${i}.amount`, "This bill is not open for payment (already paid, or not this supplier's).");
            if (amountHere.gt(dec(doc.amountDue))) {
              throw fieldError("OVERPAYMENT", `allocations.${i}.amount`, `Only ${formatAmount(doc.amountDue)} is still owed on ${doc.number}.`);
            }
            return [{ purchaseId: a.purchaseId, openingBalanceId: a.openingBalanceId, amount: amountHere }];
          });
          const allocated = allocations.reduce((s, a) => s.plus(a.amount), dec(0));
          if (!allocated.eq(amount)) {
            throw fieldError("ALLOCATION_MISMATCH", "amount", `The amounts against each bill add up to ${formatAmount(allocated)}, not ${formatAmount(amount)}.`);
          }
        } else {
          if (amount.gt(totalDue)) {
            throw fieldError("OVERPAYMENT", "amount", `Only ${formatAmount(totalDue)} is owed to ${supplier.name}. A payment can't be more than that.`);
          }
          allocations = allocateOldestFirst(amount, docs);
        }

        const payment = await insertSupplierPayment(tx, ctx, {
          supplierId: supplier.id,
          amount,
          paymentMethodId: input.paymentMethodId,
          paidOn: input.paidOn,
          reference: input.reference,
          notes: input.notes,
          allocations,
          idempotencyKey: input.idempotencyKey,
        });
        for (const a of allocations) await applyToBill(tx, a, a.amount);

        await recordAudit(tx, ctx, {
          action: "supplier_payment.recorded",
          entityType: "SupplierPayment",
          entityId: payment.id,
          changes: { paymentNumber: payment.paymentNumber, supplierId: supplier.id, amount: amount.toFixed(2), bills: allocations.length },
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

export async function voidSupplierPayment(ctx: ServiceContext, id: string, input: ReasonInput): Promise<SavedPayment> {
  requirePermission(ctx.user, "supplier_payments.manage");
  const head = await prisma.supplierPayment.findUnique({ where: { id }, select: { supplierId: true } });
  if (!head) throw new NotFoundError("Payment");
  return withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      await lockSupplier(tx, head.supplierId);
      const [payment] = await tx.$queryRaw<{ paymentNumber: string; status: string; amount: string }[]>`
        SELECT payment_number AS "paymentNumber", status::text AS status, amount::text AS amount
          FROM supplier_payment WHERE id = ${id}::uuid FOR UPDATE`;
      if (payment.status === "VOIDED") return { id, paymentNumber: payment.paymentNumber, replayed: true };

      const allocations = await tx.supplierPaymentAllocation.findMany({ where: { paymentId: id }, orderBy: { id: "asc" } });
      await tx.supplierPayment.update({ where: { id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: ctx.user.id, voidReason: input.reason } });
      await postSupplierEntry(tx, {
        supplierId: head.supplierId,
        type: "PAYMENT_VOID",
        amount: payment.amount,
        source: { supplierPaymentId: id },
        description: `Payment ${payment.paymentNumber} voided: ${input.reason}`,
        createdById: ctx.user.id,
      });
      for (const a of allocations) await applyToBill(tx, a, dec(a.amount).negated());

      await recordAudit(tx, ctx, {
        action: "supplier_payment.voided",
        entityType: "SupplierPayment",
        entityId: id,
        changes: { paymentNumber: payment.paymentNumber, amount: payment.amount, reason: input.reason },
      });
      return { id, paymentNumber: payment.paymentNumber, replayed: false };
    }, TX_OPTIONS),
  );
}

async function findByIdempotencyKey(ctx: ServiceContext, key: string, db: Db = prisma): Promise<SavedPayment | null> {
  const existing = await db.supplierPayment.findUnique({ where: { idempotencyKey: key }, select: { id: true, paymentNumber: true, createdById: true } });
  if (!existing) return null;
  if (existing.createdById !== ctx.user.id) throw new ConflictError("This form was already submitted by another user. Reload the page.");
  return { id: existing.id, paymentNumber: existing.paymentNumber, replayed: true };
}

// ── Opening balances ────────────────────────────────────────────────────────

export async function createOpeningBalance(ctx: ServiceContext, supplierId: string, input: OpeningBalanceInput) {
  requirePermission(ctx.user, "supplier_payments.manage");
  const localization = await getSetting("localization");
  if (input.asOfDate > localDateString(new Date(), localization.timezone)) {
    throw fieldError("DATE_IN_FUTURE", "asOfDate", "The date can't be in the future.");
  }
  return prisma.$transaction(async (tx) => {
    const supplier = await lockSupplier(tx, supplierId);
    if (!supplier) throw new NotFoundError("Supplier");
    const existing = await tx.supplierOpeningBalance.findFirst({ where: { supplierId, voidedAt: null }, select: { id: true } });
    if (existing) {
      throw new BusinessRuleError("OPENING_BALANCE_EXISTS", `${supplier.name} already has an opening balance. Void it first if it is wrong.`);
    }
    const created = await tx.supplierOpeningBalance.create({
      data: { supplierId, amount: input.amount, asOfDate: parseDateOnly(input.asOfDate), notes: input.notes, createdById: ctx.user.id },
      select: { id: true },
    });
    await postSupplierEntry(tx, {
      supplierId,
      type: "OPENING_BALANCE",
      amount: input.amount,
      source: { openingBalanceId: created.id },
      description: `Opening balance as of ${input.asOfDate}`,
      createdById: ctx.user.id,
    });
    await recordAudit(tx, ctx, {
      action: "supplier.opening_balance_set",
      entityType: "Supplier",
      entityId: supplierId,
      changes: { amount: input.amount, asOfDate: input.asOfDate },
    });
    return created;
  });
}

/** Only while nothing has been paid against it (void the payments first). */
export async function voidOpeningBalance(ctx: ServiceContext, id: string, input: ReasonInput) {
  requirePermission(ctx.user, "supplier_payments.manage");
  const head = await prisma.supplierOpeningBalance.findUnique({ where: { id }, select: { supplierId: true } });
  if (!head) throw new NotFoundError("Opening balance");
  return prisma.$transaction(async (tx) => {
    await lockSupplier(tx, head.supplierId);
    const row = await tx.supplierOpeningBalance.findUniqueOrThrow({ where: { id } });
    if (row.voidedAt) return { id };
    if (dec(row.paidAmount).gt(0)) {
      throw new BusinessRuleError("OPENING_BALANCE_PAID", "Payments have been made against this opening balance. Void those payments first.");
    }
    await tx.supplierOpeningBalance.update({ where: { id }, data: { voidedAt: new Date(), voidedById: ctx.user.id, voidReason: input.reason } });
    await postSupplierEntry(tx, {
      supplierId: row.supplierId,
      type: "OPENING_BALANCE_VOID",
      amount: row.amount,
      source: { openingBalanceId: id },
      description: `Opening balance voided: ${input.reason}`,
      createdById: ctx.user.id,
    });
    await recordAudit(tx, ctx, {
      action: "supplier.opening_balance_voided",
      entityType: "Supplier",
      entityId: row.supplierId,
      changes: { amount: row.amount.toString(), reason: input.reason },
    });
    return { id };
  });
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** Bills still to be paid, for the payment form. */
export async function getOpenDocuments(user: PermissionSubject, supplierId: string) {
  requirePermission(user, "purchases.view");
  const supplier = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true, name: true } });
  if (!supplier) throw new NotFoundError("Supplier");
  const localization = await getSetting("localization");
  const documents = await openDocuments(prisma, supplierId, false, localization.timezone);
  return { supplier, documents, totalDue: documents.reduce((s, d) => s.plus(dec(d.amountDue)), dec(0)).toFixed(2) };
}
export type OpenDocuments = Awaited<ReturnType<typeof getOpenDocuments>>;

export async function listSupplierPayments(user: PermissionSubject, query: SupplierPaymentListQuery) {
  requirePermission(user, "purchases.view");
  const and: Prisma.SupplierPaymentWhereInput[] = [];
  if (query.supplierId) and.push({ supplierId: query.supplierId });
  if (query.status) and.push({ status: query.status });
  for (const token of searchTokens(query.q)) {
    and.push({
      OR: [
        { paymentNumber: { contains: token.toUpperCase() } },
        { reference: { contains: token, mode: "insensitive" } },
        { supplier: { name: { contains: token, mode: "insensitive" } } },
      ],
    });
  }
  const where: Prisma.SupplierPaymentWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.supplierPayment.findMany({
      where,
      select: {
        id: true,
        paymentNumber: true,
        amount: true,
        paidOn: true,
        reference: true,
        status: true,
        createdAt: true,
        supplier: { select: { id: true, name: true } },
        paymentMethod: { select: { name: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: [{ createdAt: "desc" }, { paymentNumber: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.supplierPayment.count({ where }),
  ]);
  return { rows, total, page: query.page, pageSize: query.pageSize };
}
export type SupplierPaymentListRow = Awaited<ReturnType<typeof listSupplierPayments>>["rows"][number];

export async function getSupplierPayment(user: PermissionSubject, id: string) {
  requirePermission(user, "purchases.view");
  const payment = await prisma.supplierPayment.findUnique({
    where: { id },
    include: {
      supplier: { select: { id: true, code: true, name: true } },
      paymentMethod: { select: { name: true } },
      createdBy: { select: { fullName: true } },
      voidedBy: { select: { fullName: true } },
      allocations: {
        orderBy: { id: "asc" },
        include: {
          purchase: { select: { id: true, purchaseNumber: true, supplierInvoiceNumber: true, grandTotal: true } },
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
export type SupplierPaymentDetail = Awaited<ReturnType<typeof getSupplierPayment>>;
