import "server-only";
import { prisma, type Db, type TxClient } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { withDbRetry } from "@/lib/db-errors";
import { BusinessRuleError, ConflictError, fieldConflict, NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { dec, formatAmount, roundMoney } from "@/lib/money";
import { addDays, localDateString, parseDateOnly, toDateOnly } from "@/lib/dates";
import { searchTokens } from "@/lib/catalog/normalize";
import { isWholeNumber } from "@/lib/validations/common";
import { computePurchaseTotals, purchaseDue, purchasePaymentStatus } from "@/lib/purchases/totals";
import type { PurchaseCreateInput, PurchaseListQuery, PurchaseUpdateInput, ReasonInput, ReceivePurchaseInput } from "@/lib/validations/purchases";
import { applyMovement } from "@/repositories/inventory.repository";
import { lockSupplier, postSupplierEntry } from "@/repositories/supplier-ledger.repository";
import { recordAudit } from "./audit.service";
import { nextDocumentNumber } from "./document-number.service";
import { getStockLocations } from "./inventory.service";
import { getSetting } from "./settings.service";
import { activePaymentMethod, insertSupplierPayment } from "./supplier-payment.service";

/**
 * Purchases (BUSINESS_RULES PUR-01..12, docs/DATABASE_DESIGN.md §3.7).
 *
 *   DRAFT ──receive──▶ RECEIVED   stock in at landed cost, supplier owed the grand total
 *     └────cancel───▶ CANCELLED   kept for the record
 *
 * A draft is edited freely and touches neither stock nor the supplier account. Receiving is one
 * transaction: it either does everything (stock, average costs, ledger rows, supplier balance,
 * an optional payment) or nothing. A received purchase is never edited (a database trigger
 * guarantees it); mistakes are corrected with a purchase return.
 *
 * Locks, always in this order so concurrent work can't deadlock:
 *   supplier row → purchase row → product rows (share) → inventory levels (by product id).
 * Every change to money owed to a supplier locks the supplier row first, so receipts, payments,
 * returns and voids for one supplier run one at a time.
 *
 * Who sees what: anyone with purchases.view sees purchase documents, including their prices (they
 * are the supplier's bill). Average costs and stock values stay behind products.view_cost.
 */

type LineProduct = { id: string; name: string; unit: string; allowFractionalQty: boolean; archivedAt: Date | null };

const lineError = (index: number, code: string, message: string, field = "quantity") =>
  new BusinessRuleError(code, message, { fieldErrors: { [`lines.${index}.${field}`]: [message] } });

const fieldError = (code: string, field: string, message: string) => new BusinessRuleError(code, message, { fieldErrors: { [field]: [message] } });

export type SavedPurchase = { id: string; purchaseNumber: string; replayed: boolean };

const TX_OPTIONS = { maxWait: 5_000, timeout: 30_000 };

// ── Drafts ──────────────────────────────────────────────────────────────────

export async function createPurchase(ctx: ServiceContext, input: PurchaseCreateInput): Promise<SavedPurchase> {
  requirePermission(ctx.user, "purchases.manage");
  const replay = await findByIdempotencyKey(ctx, input.idempotencyKey);
  if (replay) return replay;
  await consumeRateLimit(`purchase:${ctx.user.id}`, RATE_LIMITS.purchaseDocuments);
  const { main } = await getStockLocations();
  const { branchId } = await prisma.inventoryLocation.findUniqueOrThrow({ where: { id: main.id }, select: { branchId: true } });

  try {
    return await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        // Identical submits queue here; the second one finds the first one's draft.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 0))`;
        const again = await findByIdempotencyKey(ctx, input.idempotencyKey, tx);
        if (again) return again;

        await checkSupplier(tx, input.supplierId);
        await checkInvoiceNumber(tx, input.supplierId, input.supplierInvoiceNumber, null);
        await checkLineProducts(tx, input);
        const totals = computePurchaseTotals(input);
        const purchaseNumber = await nextDocumentNumber(tx, "PURCHASE");
        const created = await tx.purchase.create({
          data: {
            purchaseNumber,
            branchId,
            locationId: main.id,
            idempotencyKey: input.idempotencyKey,
            createdById: ctx.user.id,
            ...draftData(input, totals),
            items: { create: itemRows(input, totals) },
            charges: { create: chargeRows(input) },
          },
          select: { id: true, purchaseNumber: true },
        });
        await recordAudit(tx, ctx, {
          action: "purchase.created",
          entityType: "Purchase",
          entityId: created.id,
          changes: { purchaseNumber, supplierId: input.supplierId, lines: input.lines.length, grandTotal: totals.grandTotal.toFixed(2) },
        });
        return { ...created, replayed: false };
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

/** Replace a draft's header, lines and charges with what the form sent. */
export async function updatePurchase(ctx: ServiceContext, id: string, input: PurchaseUpdateInput): Promise<SavedPurchase> {
  requirePermission(ctx.user, "purchases.manage");
  return withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const current = await lockPurchase(tx, id);
      if (current.status !== "DRAFT") throw notDraft(current);
      await checkSupplier(tx, input.supplierId);
      await checkInvoiceNumber(tx, input.supplierId, input.supplierInvoiceNumber, id);
      await checkLineProducts(tx, input);
      const totals = computePurchaseTotals(input);
      await tx.purchaseItem.deleteMany({ where: { purchaseId: id } });
      await tx.purchaseCharge.deleteMany({ where: { purchaseId: id } });
      await tx.purchase.update({
        where: { id },
        data: { ...draftData(input, totals), items: { create: itemRows(input, totals) }, charges: { create: chargeRows(input) } },
      });
      await recordAudit(tx, ctx, {
        action: "purchase.updated",
        entityType: "Purchase",
        entityId: id,
        changes: { purchaseNumber: current.purchaseNumber, supplierId: input.supplierId, lines: input.lines.length, grandTotal: totals.grandTotal.toFixed(2) },
      });
      return { id, purchaseNumber: current.purchaseNumber, replayed: false };
    }, TX_OPTIONS),
  );
}

export async function cancelPurchase(ctx: ServiceContext, id: string, input: ReasonInput): Promise<SavedPurchase> {
  requirePermission(ctx.user, "purchases.manage");
  return prisma.$transaction(async (tx) => {
    const current = await lockPurchase(tx, id);
    if (current.status === "CANCELLED") return { id, purchaseNumber: current.purchaseNumber, replayed: true };
    if (current.status !== "DRAFT") {
      throw new BusinessRuleError("PURCHASE_NOT_DRAFT", `${current.purchaseNumber} is already received, so it can't be cancelled. Return the goods instead.`);
    }
    await tx.purchase.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: ctx.user.id, cancelReason: input.reason } });
    await recordAudit(tx, ctx, {
      action: "purchase.cancelled",
      entityType: "Purchase",
      entityId: id,
      changes: { purchaseNumber: current.purchaseNumber, reason: input.reason },
    });
    return { id, purchaseNumber: current.purchaseNumber, replayed: false };
  });
}

// ── Receiving ───────────────────────────────────────────────────────────────

export async function receivePurchase(ctx: ServiceContext, id: string, input: ReceivePurchaseInput): Promise<SavedPurchase & { paymentNumber: string | null }> {
  requirePermission(ctx.user, "purchases.manage");
  if (input.payment) requirePermission(ctx.user, "supplier_payments.manage");
  const head = await prisma.purchase.findUnique({ where: { id }, select: { supplierId: true, status: true, purchaseNumber: true } });
  if (!head) throw new NotFoundError("Purchase");
  // A repeated click after success: nothing to do (checked again under the lock below).
  if (head.status === "RECEIVED") return { id, purchaseNumber: head.purchaseNumber, replayed: true, paymentNumber: null };
  await consumeRateLimit(`purchase:${ctx.user.id}`, RATE_LIMITS.purchaseDocuments);
  const localization = await getSetting("localization");

  return withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const supplier = await lockSupplier(tx, head.supplierId);
      const current = await lockPurchase(tx, id);
      if (current.status === "RECEIVED") return { id, purchaseNumber: current.purchaseNumber, replayed: true, paymentNumber: null };
      if (current.status === "CANCELLED") throw new BusinessRuleError("PURCHASE_CANCELLED", `${current.purchaseNumber} was cancelled and can't be received.`);
      if (!supplier || current.supplierId !== head.supplierId) {
        throw new ConflictError("This purchase was changed while it was being received. Reload the page and try again.");
      }
      if (!supplier.isActive) throw new BusinessRuleError("SUPPLIER_INACTIVE", `${supplier.name} is inactive. Reactivate the supplier before receiving their goods.`);

      const purchase = await tx.purchase.findUniqueOrThrow({
        where: { id },
        include: { items: { orderBy: { productId: "asc" }, include: { product: { select: { id: true, name: true, unit: true, allowFractionalQty: true, archivedAt: true } } } } },
      });
      if (!purchase.items.length) throw new BusinessRuleError("PURCHASE_EMPTY", "Add at least one product before receiving.");

      // The products' rules may have changed since the draft was saved.
      await tx.$queryRaw`SELECT id FROM product WHERE id = ANY(${purchase.items.map((i) => i.productId)}::uuid[]) ORDER BY id FOR SHARE`;
      for (const item of purchase.items) {
        if (item.product.archivedAt) {
          throw new BusinessRuleError("PRODUCT_ARCHIVED", `"${item.product.name}" is archived. Restore it or remove it from the purchase.`);
        }
        if (!item.product.allowFractionalQty && !isWholeNumber(item.quantity.toString())) {
          throw new BusinessRuleError("WHOLE_UNITS_ONLY", `"${item.product.name}" is counted in whole ${item.product.unit}. Edit the purchase first.`);
        }
      }

      // Stock in, line by line in product-id order (the same lock order as every other stock change).
      const reason = `${purchase.purchaseNumber} · ${supplier.name}`;
      for (const item of purchase.items) {
        await applyMovement(tx, {
          productId: item.productId,
          locationId: purchase.locationId,
          type: "PURCHASE_RECEIPT",
          quantity: dec(item.quantity),
          unitCost: dec(item.landedUnitCost),
          source: { purchaseItemId: item.id },
          reason,
          createdById: ctx.user.id,
        });
        // The reference "last purchase price" used as a fallback cost elsewhere.
        await tx.product.update({ where: { id: item.productId }, data: { purchasePrice: roundMoney(item.landedUnitCost).toString() } });
      }

      const receivedAt = new Date();
      const today = localDateString(receivedAt, localization.timezone);
      const dueDate =
        purchase.dueDate ??
        (supplier.paymentTermsDays !== null
          ? parseDateOnly(addDays(purchase.supplierInvoiceDate ? toDateOnly(purchase.supplierInvoiceDate) : today, supplier.paymentTermsDays))
          : null);

      const grandTotal = dec(purchase.grandTotal);
      let paidAmount = dec(0);
      let methodId: string | null = null;
      if (input.payment) {
        paidAmount = dec(input.payment.amount);
        if (paidAmount.gt(grandTotal)) {
          throw fieldError("OVERPAYMENT", "payment.amount", `The payment can't be more than the purchase total (${formatAmount(grandTotal)}).`);
        }
        methodId = (await activePaymentMethod(tx, input.payment.paymentMethodId, "payment.paymentMethodId")).id;
      }
      const money = { grandTotal, paidAmount, returnedAmount: 0, refundedAmount: 0 };
      await tx.purchase.update({
        where: { id },
        data: {
          status: "RECEIVED",
          receivedAt,
          receivedById: ctx.user.id,
          dueDate,
          paidAmount: paidAmount.toString(),
          paymentStatus: purchasePaymentStatus(money),
        },
      });
      await postSupplierEntry(tx, {
        supplierId: supplier.id,
        type: "PURCHASE",
        amount: grandTotal,
        source: { purchaseId: id },
        description: `Purchase ${purchase.purchaseNumber}${purchase.supplierInvoiceNumber ? ` (invoice ${purchase.supplierInvoiceNumber})` : ""}`,
        createdById: ctx.user.id,
      });

      let paymentNumber: string | null = null;
      if (input.payment && methodId) {
        const payment = await insertSupplierPayment(tx, ctx, {
          supplierId: supplier.id,
          amount: paidAmount,
          paymentMethodId: methodId,
          paidOn: today,
          reference: input.payment.reference,
          notes: `Paid on receipt of ${purchase.purchaseNumber}`,
          allocations: [{ purchaseId: id, openingBalanceId: null, amount: paidAmount }],
        });
        paymentNumber = payment.paymentNumber;
      }

      await recordAudit(tx, ctx, {
        action: "purchase.received",
        entityType: "Purchase",
        entityId: id,
        changes: {
          purchaseNumber: purchase.purchaseNumber,
          supplierId: supplier.id,
          grandTotal: grandTotal.toFixed(2),
          lines: purchase.items.length,
          paymentNumber,
          paidAmount: paidAmount.toFixed(2),
        },
      });
      return { id, purchaseNumber: purchase.purchaseNumber, replayed: false, paymentNumber };
    }, TX_OPTIONS),
  );
}

// ── Helpers ─────────────────────────────────────────────────────────────────

type DraftInput = PurchaseUpdateInput;

function draftData(input: DraftInput, totals: ReturnType<typeof computePurchaseTotals>) {
  return {
    supplierId: input.supplierId,
    supplierInvoiceNumber: input.supplierInvoiceNumber,
    supplierInvoiceDate: input.supplierInvoiceDate ? parseDateOnly(input.supplierInvoiceDate) : null,
    dueDate: input.dueDate ? parseDateOnly(input.dueDate) : null,
    notes: input.notes,
    subtotal: totals.subtotal.toString(),
    discountAmount: totals.discountAmount.toString(),
    chargesTotal: totals.chargesTotal.toString(),
    taxAmount: totals.taxAmount.toString(),
    grandTotal: totals.grandTotal.toString(),
  };
}

function itemRows(input: DraftInput, totals: ReturnType<typeof computePurchaseTotals>) {
  return input.lines.map((line, i) => ({
    productId: line.productId,
    quantity: line.quantity,
    unitCost: line.unitCost,
    discountAmount: totals.lines[i].discount.toString(),
    lineTotal: totals.lines[i].lineTotal.toString(),
    landedTotal: totals.lines[i].landedTotal.toString(),
    landedUnitCost: totals.lines[i].landedUnitCost.toString(),
    sortOrder: i,
  }));
}

function chargeRows(input: DraftInput) {
  return input.charges.map((c, i) => ({ description: c.description, amount: c.amount, sortOrder: i }));
}

type LockedPurchase = { id: string; purchaseNumber: string; status: "DRAFT" | "RECEIVED" | "CANCELLED"; supplierId: string };

async function lockPurchase(tx: TxClient, id: string): Promise<LockedPurchase> {
  const rows = await tx.$queryRaw<LockedPurchase[]>`
    SELECT id::text AS id, purchase_number AS "purchaseNumber", status::text AS status, supplier_id::text AS "supplierId"
      FROM purchase WHERE id = ${id}::uuid FOR UPDATE`;
  if (!rows[0]) throw new NotFoundError("Purchase");
  return rows[0];
}

const notDraft = (p: LockedPurchase) =>
  new BusinessRuleError(
    "PURCHASE_NOT_DRAFT",
    p.status === "RECEIVED" ? `${p.purchaseNumber} is already received and can't be edited. Return the goods instead.` : `${p.purchaseNumber} was cancelled.`,
  );

async function checkSupplier(db: Db, supplierId: string) {
  const supplier = await db.supplier.findUnique({ where: { id: supplierId }, select: { isActive: true, name: true } });
  if (!supplier) throw fieldError("SUPPLIER_NOT_FOUND", "supplierId", "This supplier no longer exists.");
  if (!supplier.isActive) throw fieldError("SUPPLIER_INACTIVE", "supplierId", `${supplier.name} is inactive. Reactivate the supplier first.`);
}

/**
 * The same supplier invoice can't be entered twice (PUR-06), compared ignoring case and spaces at
 * the ends. Cancelled drafts don't count, so a cancelled entry can be keyed in again. An advisory
 * lock on (supplier, number) makes two simultaneous entries of the same bill take turns.
 */
async function checkInvoiceNumber(tx: TxClient, supplierId: string, invoiceNumber: string | null, excludeId: string | null) {
  if (!invoiceNumber) return;
  const normalized = invoiceNumber.trim().toUpperCase();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`purchase-invoice:${supplierId}:${normalized}`}, 0))`;
  const clash = await tx.$queryRaw<{ purchaseNumber: string }[]>`
    SELECT purchase_number AS "purchaseNumber" FROM purchase
     WHERE supplier_id = ${supplierId}::uuid AND status <> 'CANCELLED'
       AND upper(btrim(supplier_invoice_number)) = ${normalized}
       AND (${excludeId}::uuid IS NULL OR id <> ${excludeId}::uuid)
     LIMIT 1`;
  if (clash[0]) {
    throw fieldConflict("supplierInvoiceNumber", `Invoice ${invoiceNumber} from this supplier is already recorded on ${clash[0].purchaseNumber}.`);
  }
}

async function checkLineProducts(db: Db, input: DraftInput) {
  const products = new Map(
    (
      await db.product.findMany({
        where: { id: { in: input.lines.map((l) => l.productId) } },
        select: { id: true, name: true, unit: true, allowFractionalQty: true, archivedAt: true },
      })
    ).map((p) => [p.id, p as LineProduct]),
  );
  input.lines.forEach((line, index) => {
    const product = products.get(line.productId);
    if (!product) throw lineError(index, "PRODUCT_NOT_FOUND", "This product no longer exists.", "productId");
    if (product.archivedAt) throw lineError(index, "PRODUCT_ARCHIVED", `"${product.name}" is archived. Restore it before buying it.`, "productId");
    if (!product.allowFractionalQty && !isWholeNumber(line.quantity)) {
      throw lineError(index, "WHOLE_UNITS_ONLY", `"${product.name}" is counted in whole ${product.unit}.`);
    }
  });
}

async function findByIdempotencyKey(ctx: ServiceContext, key: string, db: Db = prisma): Promise<SavedPurchase | null> {
  const existing = await db.purchase.findUnique({ where: { idempotencyKey: key }, select: { id: true, purchaseNumber: true, createdById: true } });
  if (!existing) return null;
  if (existing.createdById !== ctx.user.id) throw new ConflictError("This form was already submitted by another user. Reload the page.");
  return { id: existing.id, purchaseNumber: existing.purchaseNumber, replayed: true };
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** Still owed, and whether it is overdue (unpaid after its due date, in the shop's timezone). */
export function dueInfo(
  p: { status: string; grandTotal: Prisma.Decimal; paidAmount: Prisma.Decimal; returnedAmount: Prisma.Decimal; refundedAmount: Prisma.Decimal; dueDate: Date | null },
  today: string,
) {
  const due = p.status === "RECEIVED" ? purchaseDue(p) : dec(0);
  const overdue = p.status === "RECEIVED" && due.gt(0) && p.dueDate !== null && toDateOnly(p.dueDate) < today;
  return { amountDue: due.toFixed(2), overdue };
}

export async function listPurchases(user: PermissionSubject, query: PurchaseListQuery) {
  requirePermission(user, "purchases.view");
  const localization = await getSetting("localization");
  const today = localDateString(new Date(), localization.timezone);
  const and: Prisma.PurchaseWhereInput[] = [];
  if (query.status) and.push({ status: query.status });
  if (query.supplierId) and.push({ supplierId: query.supplierId });
  if (query.payment === "OVERDUE") {
    and.push({ status: "RECEIVED", paymentStatus: { not: "PAID" }, dueDate: { lt: parseDateOnly(today) } });
  } else if (query.payment) {
    and.push({ status: "RECEIVED", paymentStatus: query.payment });
  }
  for (const token of searchTokens(query.q)) {
    and.push({
      OR: [
        { purchaseNumber: { contains: token.toUpperCase() } },
        { supplierInvoiceNumber: { contains: token, mode: "insensitive" } },
        { supplier: { name: { contains: token, mode: "insensitive" } } },
      ],
    });
  }
  const where: Prisma.PurchaseWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.purchase.findMany({
      where,
      select: {
        id: true,
        purchaseNumber: true,
        status: true,
        paymentStatus: true,
        supplierInvoiceNumber: true,
        grandTotal: true,
        paidAmount: true,
        returnedAmount: true,
        refundedAmount: true,
        dueDate: true,
        createdAt: true,
        receivedAt: true,
        supplier: { select: { id: true, name: true } },
        _count: { select: { items: true } },
      },
      orderBy: [{ createdAt: "desc" }, { purchaseNumber: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.purchase.count({ where }),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, ...dueInfo(r, today) })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
export type PurchaseListRow = Awaited<ReturnType<typeof listPurchases>>["rows"][number];

export async function getPurchase(user: PermissionSubject, id: string) {
  requirePermission(user, "purchases.view");
  const [purchase, localization] = await Promise.all([
    prisma.purchase.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, code: true, name: true, phone: true, address: true, paymentTermsDays: true, isActive: true } },
        location: { select: { name: true } },
        createdBy: { select: { fullName: true } },
        receivedBy: { select: { fullName: true } },
        cancelledBy: { select: { fullName: true } },
        items: {
          orderBy: { sortOrder: "asc" },
          include: { product: { select: { id: true, sku: true, name: true, unit: true, allowFractionalQty: true } } },
        },
        charges: { orderBy: { sortOrder: "asc" } },
        allocations: {
          orderBy: { payment: { createdAt: "asc" } },
          include: { payment: { select: { id: true, paymentNumber: true, paidOn: true, status: true, paymentMethod: { select: { name: true } } } } },
        },
        returns: {
          orderBy: { createdAt: "asc" },
          select: { id: true, returnNumber: true, createdAt: true, totalAmount: true, refundAmount: true, location: { select: { name: true } } },
        },
      },
    }),
    getSetting("localization"),
  ]);
  if (!purchase) throw new NotFoundError("Purchase");
  const returned = await prisma.purchaseReturnItem.groupBy({
    by: ["purchaseItemId"],
    where: { purchaseItemId: { in: purchase.items.map((i) => i.id) } },
    _sum: { quantity: true, lineTotal: true },
  });
  const returnedBy = new Map(returned.map((r) => [r.purchaseItemId, r._sum]));
  const today = localDateString(new Date(), localization.timezone);
  const { idempotencyKey: _key, ...rest } = purchase;
  void _key; // the form's internal token: never sent back
  return {
    ...rest,
    ...dueInfo(purchase, today),
    items: purchase.items.map((item) => ({
      ...item,
      returnedQuantity: (returnedBy.get(item.id)?.quantity ?? dec(0)).toString(),
      returnedValue: (returnedBy.get(item.id)?.lineTotal ?? dec(0)).toString(),
    })),
  };
}
export type PurchaseDetail = Awaited<ReturnType<typeof getPurchase>>;
