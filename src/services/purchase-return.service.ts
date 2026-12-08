import "server-only";
import { prisma, type Db } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { withDbRetry } from "@/lib/db-errors";
import { BusinessRuleError, ConflictError, NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { dec, formatAmount, maxDecimal, minDecimal, roundMoney } from "@/lib/money";
import { searchTokens } from "@/lib/catalog/normalize";
import { isWholeNumber } from "@/lib/validations/common";
import { purchaseDue, purchasePaymentStatus } from "@/lib/purchases/totals";
import type { PurchaseReturnInput, PurchaseReturnListQuery } from "@/lib/validations/purchases";
import { applyMovement } from "@/repositories/inventory.repository";
import { lockSupplier, postSupplierEntry } from "@/repositories/supplier-ledger.repository";
import { recordAudit } from "./audit.service";
import { nextDocumentNumber } from "./document-number.service";
import { getStockLocations } from "./inventory.service";
import { activePaymentMethod } from "./supplier-payment.service";

/**
 * Returns to the supplier (PR-…, BUSINESS_RULES RET-05..07).
 *
 *   * A return refers to one received purchase. Per line: quantity ≤ received − already returned,
 *     and it must be in stock at the chosen location (shop floor or damaged stock).
 *   * The goods leave at the line's original landed cost, and the average cost of what remains is
 *     recalculated (docs/DATABASE_DESIGN.md §7).
 *   * Value per line: quantity × landed unit cost, except that returning everything that is left
 *     of a line credits exactly the rest of that line's landed total, so a full return credits
 *     exactly what the purchase charged.
 *   * Settlement: the value first reduces what is still owed on the purchase (a credit). If the
 *     goods were already paid for, the rest is money the supplier pays back (a refund), recorded
 *     with how it was paid back. The purchase never ends up overpaid.
 *
 * A return is never edited or deleted.
 */

const fieldError = (code: string, field: string, message: string, details: Record<string, unknown> = {}) =>
  new BusinessRuleError(code, message, { ...details, fieldErrors: { [field]: [message] } });

const lineError = (index: number, code: string, message: string) => fieldError(code, `lines.${index}.quantity`, message);

export type SavedReturn = { id: string; returnNumber: string; replayed: boolean };

export async function createPurchaseReturn(ctx: ServiceContext, input: PurchaseReturnInput): Promise<SavedReturn> {
  requirePermission(ctx.user, "returns.purchases");
  const replay = await findByIdempotencyKey(ctx, input.idempotencyKey);
  if (replay) return replay;
  const head = await prisma.purchase.findUnique({ where: { id: input.purchaseId }, select: { supplierId: true } });
  if (!head) throw new NotFoundError("Purchase");
  await consumeRateLimit(`purchase:${ctx.user.id}`, RATE_LIMITS.purchaseDocuments);
  const locations = await getStockLocations();
  const location = input.from === "DAMAGED" ? locations.damaged : locations.main;

  try {
    return await withDbRetry(() =>
      prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 0))`;
          const again = await findByIdempotencyKey(ctx, input.idempotencyKey, tx);
          if (again) return again;

          const supplier = await lockSupplier(tx, head.supplierId);
          const [locked] = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM purchase WHERE id = ${input.purchaseId}::uuid FOR UPDATE`;
          if (!supplier || !locked) throw new NotFoundError("Purchase");
          if (locked.status !== "RECEIVED") throw new BusinessRuleError("PURCHASE_NOT_RECEIVED", "Only received purchases can be returned.");

          const purchase = await tx.purchase.findUniqueOrThrow({
            where: { id: input.purchaseId },
            include: { items: { include: { product: { select: { id: true, name: true, unit: true, allowFractionalQty: true } } } } },
          });
          const items = new Map(purchase.items.map((i) => [i.id, i]));
          const already = new Map(
            (
              await tx.purchaseReturnItem.groupBy({
                by: ["purchaseItemId"],
                where: { purchaseItemId: { in: purchase.items.map((i) => i.id) } },
                _sum: { quantity: true, lineTotal: true },
              })
            ).map((r) => [r.purchaseItemId, { quantity: dec(r._sum.quantity ?? 0), value: dec(r._sum.lineTotal ?? 0) }]),
          );

          // Work out every line before writing anything; report problems against the form row.
          const lines = input.lines.map((line, index) => {
            const item = items.get(line.purchaseItemId);
            if (!item) throw lineError(index, "LINE_NOT_ON_PURCHASE", "This line is not on the purchase.");
            const quantity = dec(line.quantity);
            if (!item.product.allowFractionalQty && !isWholeNumber(line.quantity)) {
              throw lineError(index, "WHOLE_UNITS_ONLY", `"${item.product.name}" is counted in whole ${item.product.unit}.`);
            }
            const done = already.get(item.id) ?? { quantity: dec(0), value: dec(0) };
            const remaining = dec(item.quantity).minus(done.quantity);
            if (quantity.gt(remaining)) {
              throw lineError(
                index,
                "RETURN_EXCEEDS_RECEIVED",
                remaining.lte(0)
                  ? `All of "${item.product.name}" on this purchase has already been returned.`
                  : `Only ${remaining.toString()} ${item.product.unit} of "${item.product.name}" can still be returned.`,
              );
            }
            const valueLeft = dec(item.landedTotal).minus(done.value);
            const value = quantity.eq(remaining) ? valueLeft : minDecimal(roundMoney(quantity.times(dec(item.landedUnitCost))), valueLeft);
            return { index, item, quantity, value };
          });

          const total = lines.reduce((s, l) => s.plus(l.value), dec(0));
          if (total.lte(0)) throw new BusinessRuleError("RETURN_HAS_NO_VALUE", "These items were free of charge on the purchase, so there is nothing to return for credit.");
          const dueBefore = purchaseDue(purchase);
          const credit = minDecimal(total, maxDecimal(dueBefore, dec(0)));
          const refund = total.minus(credit);
          let refundMethodId: string | null = null;
          if (refund.gt(0)) {
            if (!input.refund) {
              throw fieldError(
                "REFUND_DETAILS_REQUIRED",
                "refund.paymentMethodId",
                `These goods were already paid for: the supplier owes the shop ${formatAmount(refund)}. Choose how the money is paid back.`,
                { refundAmount: refund.toFixed(2) },
              );
            }
            refundMethodId = (await activePaymentMethod(tx, input.refund.paymentMethodId, "refund.paymentMethodId")).id;
          }

          const returnNumber = await nextDocumentNumber(tx, "PURCHASE_RETURN");
          const created = await tx.purchaseReturn.create({
            data: {
              returnNumber,
              purchaseId: purchase.id,
              supplierId: purchase.supplierId,
              locationId: location.id,
              reason: input.reason,
              notes: input.notes,
              totalAmount: total.toFixed(2),
              creditAmount: credit.toFixed(2),
              refundAmount: refund.toFixed(2),
              refundMethodId,
              refundReference: refund.gt(0) ? (input.refund?.reference ?? null) : null,
              idempotencyKey: input.idempotencyKey,
              createdById: ctx.user.id,
            },
            select: { id: true, returnNumber: true },
          });

          // Stock out in product-id order, at the cost each line came in at.
          const reason = `${returnNumber} to ${supplier.name}: ${input.reason}`;
          for (const line of [...lines].sort((a, b) => a.item.productId.localeCompare(b.item.productId))) {
            const returnItem = await tx.purchaseReturnItem.create({
              data: {
                returnId: created.id,
                purchaseItemId: line.item.id,
                productId: line.item.productId,
                quantity: line.quantity.toString(),
                unitCost: line.item.landedUnitCost.toString(),
                lineTotal: line.value.toFixed(2),
              },
              select: { id: true },
            });
            try {
              await applyMovement(tx, {
                productId: line.item.productId,
                locationId: location.id,
                type: "PURCHASE_RETURN",
                quantity: line.quantity,
                unitCost: dec(line.item.landedUnitCost),
                exitAtCost: true,
                source: { purchaseReturnItemId: returnItem.id },
                reason,
                createdById: ctx.user.id,
              });
            } catch (error) {
              if (error instanceof BusinessRuleError && error.code === "INSUFFICIENT_STOCK") {
                const available = String(error.details?.available ?? "0");
                throw lineError(
                  line.index,
                  "INSUFFICIENT_STOCK",
                  `Only ${available} ${line.item.product.unit} of "${line.item.product.name}" in ${location.name.toLowerCase()}.`,
                );
              }
              throw error;
            }
          }

          const money = {
            grandTotal: purchase.grandTotal,
            paidAmount: purchase.paidAmount,
            returnedAmount: dec(purchase.returnedAmount).plus(total),
            refundedAmount: dec(purchase.refundedAmount).plus(refund),
          };
          await tx.purchase.update({
            where: { id: purchase.id },
            data: {
              returnedAmount: money.returnedAmount.toFixed(2),
              refundedAmount: money.refundedAmount.toFixed(2),
              paymentStatus: purchasePaymentStatus(money),
            },
          });
          await postSupplierEntry(tx, {
            supplierId: purchase.supplierId,
            type: "RETURN",
            amount: total,
            source: { purchaseReturnId: created.id },
            description: `Return ${returnNumber} on ${purchase.purchaseNumber}`,
            createdById: ctx.user.id,
          });
          if (refund.gt(0)) {
            await postSupplierEntry(tx, {
              supplierId: purchase.supplierId,
              type: "REFUND",
              amount: refund,
              source: { purchaseReturnId: created.id },
              description: `Refund received for ${returnNumber}${input.refund?.reference ? ` (ref ${input.refund.reference})` : ""}`,
              createdById: ctx.user.id,
            });
          }

          await recordAudit(tx, ctx, {
            action: "purchase.returned",
            entityType: "PurchaseReturn",
            entityId: created.id,
            changes: {
              returnNumber,
              purchaseNumber: purchase.purchaseNumber,
              from: location.code,
              total: total.toFixed(2),
              credit: credit.toFixed(2),
              refund: refund.toFixed(2),
              lines: lines.length,
              reason: input.reason,
            },
          });
          return { ...created, replayed: false };
        },
        { maxWait: 5_000, timeout: 30_000 },
      ),
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const winner = await findByIdempotencyKey(ctx, input.idempotencyKey);
      if (winner) return winner;
    }
    throw error;
  }
}

async function findByIdempotencyKey(ctx: ServiceContext, key: string, db: Db = prisma): Promise<SavedReturn | null> {
  const existing = await db.purchaseReturn.findUnique({ where: { idempotencyKey: key }, select: { id: true, returnNumber: true, createdById: true } });
  if (!existing) return null;
  if (existing.createdById !== ctx.user.id) throw new ConflictError("This form was already submitted by another user. Reload the page.");
  return { id: existing.id, returnNumber: existing.returnNumber, replayed: true };
}

// ── Reading ─────────────────────────────────────────────────────────────────

export async function listPurchaseReturns(user: PermissionSubject, query: PurchaseReturnListQuery) {
  requirePermission(user, "purchases.view");
  const and: Prisma.PurchaseReturnWhereInput[] = [];
  if (query.supplierId) and.push({ supplierId: query.supplierId });
  for (const token of searchTokens(query.q)) {
    and.push({
      OR: [
        { returnNumber: { contains: token.toUpperCase() } },
        { reason: { contains: token, mode: "insensitive" } },
        { purchase: { purchaseNumber: { contains: token.toUpperCase() } } },
        { supplier: { name: { contains: token, mode: "insensitive" } } },
      ],
    });
  }
  const where: Prisma.PurchaseReturnWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.purchaseReturn.findMany({
      where,
      select: {
        id: true,
        returnNumber: true,
        reason: true,
        totalAmount: true,
        refundAmount: true,
        createdAt: true,
        purchase: { select: { id: true, purchaseNumber: true } },
        supplier: { select: { id: true, name: true } },
        location: { select: { name: true } },
        createdBy: { select: { fullName: true } },
        _count: { select: { items: true } },
      },
      orderBy: [{ createdAt: "desc" }, { returnNumber: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.purchaseReturn.count({ where }),
  ]);
  return { rows, total, page: query.page, pageSize: query.pageSize };
}
export type PurchaseReturnListRow = Awaited<ReturnType<typeof listPurchaseReturns>>["rows"][number];

export async function getPurchaseReturn(user: PermissionSubject, id: string) {
  requirePermission(user, "purchases.view");
  const row = await prisma.purchaseReturn.findUnique({
    where: { id },
    include: {
      purchase: { select: { id: true, purchaseNumber: true, supplierInvoiceNumber: true } },
      supplier: { select: { id: true, code: true, name: true } },
      location: { select: { name: true } },
      refundMethod: { select: { name: true } },
      createdBy: { select: { fullName: true } },
      items: { orderBy: { product: { name: "asc" } }, include: { product: { select: { id: true, sku: true, name: true, unit: true } } } },
    },
  });
  if (!row) throw new NotFoundError("Purchase return");
  const { idempotencyKey: _key, ...rest } = row;
  void _key;
  return rest;
}
export type PurchaseReturnDetail = Awaited<ReturnType<typeof getPurchaseReturn>>;
