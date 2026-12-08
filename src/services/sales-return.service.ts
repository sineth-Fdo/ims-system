import "server-only";
import { prisma, type Db } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { withDbRetry } from "@/lib/db-errors";
import { BusinessRuleError, ConflictError, NotFoundError } from "@/lib/errors";
import { can, requirePermission, type PermissionSubject } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { dec, formatAmount, maxDecimal, minDecimal } from "@/lib/money";
import { addDays, localDateString, zonedMidnight } from "@/lib/dates";
import { searchTokens } from "@/lib/catalog/normalize";
import { isWholeNumber } from "@/lib/validations/common";
import { returnLineValue, saleDue, salePaymentStatus } from "@/lib/sales/totals";
import type { SalesReturnInput, SalesReturnListQuery } from "@/lib/validations/sales";
import { applyMovement } from "@/repositories/inventory.repository";
import { lockCustomer, postCustomerEntry } from "@/repositories/customer-ledger.repository";
import { recordAudit } from "./audit.service";
import { nextDocumentNumber } from "./document-number.service";
import { getStockLocations } from "./inventory.service";
import { getAllSettings } from "./settings.service";
import { lockSale } from "./sale.service";
import { activePaymentMethod } from "./supplier-payment.service";

/**
 * Customer returns (SR-…, BUSINESS_RULES RET-01..04).
 *
 *   * A return refers to one completed sale. Per line: quantity ≤ sold − already returned.
 *   * Value: what the customer actually paid for those units (discounts and tax included), never
 *     today's price (RET-02). Returning everything left of a line gives back exactly what is left
 *     of its total, so a line returned in parts refunds exactly what it cost.
 *   * Stock: goods in good condition go back on the shelf, damaged goods into damaged stock; both
 *     at the cost they left at, so the cost of goods sold is reversed exactly (RET-03).
 *   * Settlement: the value first reduces what the customer still owes on the sale (a credit sale);
 *     the rest is paid back, recorded with how. A registered customer's account gets RETURN (− the
 *     value) and REFUND (+ the money paid back), so it drops by exactly the credit (CRD-02).
 *   * Return window (setting `sales.returnWindowDays`, 0 = no limit): only users who may void sales
 *     (managers) can take a return after it, and that is recorded in the audit log.
 *
 * A return is never edited or deleted.
 */

const TX_OPTIONS = { maxWait: 5_000, timeout: 30_000 };

const fieldError = (code: string, field: string, message: string, details: Record<string, unknown> = {}) =>
  new BusinessRuleError(code, message, { ...details, fieldErrors: { [field]: [message] } });

const lineError = (index: number, code: string, message: string) => fieldError(code, `lines.${index}.quantity`, message);

export type SavedSalesReturn = { id: string; returnNumber: string; refundAmount: string; replayed: boolean };

/** Days between a sale and today, in the shop's calendar. */
function daysSince(soldAt: Date, timeZone: string, now = new Date()) {
  const [a, b] = [localDateString(soldAt, timeZone), localDateString(now, timeZone)].map((d) => {
    const [y, m, day] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, day);
  });
  return Math.round((b - a) / 86_400_000);
}

/** Whether a return may still be taken without a manager (for the UI; the service re-checks). */
export function returnWindowOpen(soldAt: Date, windowDays: number, timeZone: string, now = new Date()) {
  return windowDays <= 0 || daysSince(soldAt, timeZone, now) <= windowDays;
}

export async function createSalesReturn(ctx: ServiceContext, input: SalesReturnInput): Promise<SavedSalesReturn> {
  requirePermission(ctx.user, "returns.sales");
  const replay = await findByIdempotencyKey(ctx, input.idempotencyKey);
  if (replay) return replay;
  await consumeRateLimit(`sale:${ctx.user.id}`, RATE_LIMITS.salesDocuments);
  const [locations, settings] = await Promise.all([getStockLocations(), getAllSettings()]);
  const timeZone = settings.localization.timezone;

  try {
    return await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 0))`;
        const again = await findByIdempotencyKey(ctx, input.idempotencyKey, tx);
        if (again) return again;

        // Lock order: customer → sale. Returns, payments and a void of the same sale take turns.
        const head = await tx.sale.findUnique({ where: { id: input.saleId }, select: { customerId: true } });
        if (!head) throw new NotFoundError("Sale");
        if (head.customerId) await lockCustomer(tx, head.customerId);
        const locked = await lockSale(tx, input.saleId);
        if (locked.status !== "COMPLETED") throw new BusinessRuleError("SALE_VOIDED", `${locked.invoiceNumber} was voided, so nothing on it can be returned.`);

        const windowDays = settings.sales.returnWindowDays;
        const age = daysSince(locked.soldAt, timeZone);
        const afterWindow = windowDays > 0 && age > windowDays;
        if (afterWindow && !can(ctx.user, "sales.void")) {
          throw new BusinessRuleError(
            "RETURN_WINDOW_CLOSED",
            `${locked.invoiceNumber} is ${age} days old; returns are accepted within ${windowDays} days. A manager can still take this return.`,
            { windowDays, age },
          );
        }

        const sale = await tx.sale.findUniqueOrThrow({
          where: { id: input.saleId },
          select: {
            id: true,
            invoiceNumber: true,
            customerId: true,
            grandTotal: true,
            paidAmount: true,
            returnedAmount: true,
            refundedAmount: true,
            customer: { select: { name: true } },
            items: { include: { product: { select: { name: true, unit: true, allowFractionalQty: true, archivedAt: true } } } },
          },
        });
        const items = new Map(sale.items.map((i) => [i.id, i]));
        const already = new Map(
          (
            await tx.salesReturnItem.groupBy({
              by: ["saleItemId"],
              where: { saleItemId: { in: sale.items.map((i) => i.id) } },
              _sum: { quantity: true, lineTotal: true, taxAmount: true, lineCost: true },
            })
          ).map((r) => [
            r.saleItemId,
            { quantity: dec(r._sum.quantity ?? 0), value: dec(r._sum.lineTotal ?? 0), tax: dec(r._sum.taxAmount ?? 0), cost: dec(r._sum.lineCost ?? 0) },
          ]),
        );

        // Work out every line before writing anything; report problems against the form row.
        const lines = input.lines.map((line, index) => {
          const item = items.get(line.saleItemId);
          if (!item) throw lineError(index, "LINE_NOT_ON_SALE", "This line is not on the sale.");
          const quantity = dec(line.quantity);
          if (!item.product.allowFractionalQty && !isWholeNumber(line.quantity)) {
            throw lineError(index, "WHOLE_UNITS_ONLY", `"${item.productName}" is sold in whole ${item.unit}.`);
          }
          const done = already.get(item.id) ?? { quantity: dec(0), value: dec(0), tax: dec(0), cost: dec(0) };
          const remaining = dec(item.quantity).minus(done.quantity);
          if (quantity.gt(remaining)) {
            throw lineError(
              index,
              "RETURN_EXCEEDS_SOLD",
              remaining.lte(0)
                ? `All of "${item.productName}" on this sale has already been returned.`
                : `Only ${remaining.toString()} ${item.unit} of "${item.productName}" can still be returned.`,
            );
          }
          if (item.product.archivedAt) {
            throw lineError(index, "PRODUCT_ARCHIVED", `"${item.productName}" was archived after the sale. Restore it before taking it back into stock.`);
          }
          const value = returnLineValue(item, done, quantity);
          const location = line.condition === "DAMAGED" ? locations.damaged : locations.main;
          return { index, item, quantity, condition: line.condition, location, ...value };
        });

        const total = lines.reduce((s, l) => s.plus(l.value), dec(0));
        const taxAmount = lines.reduce((s, l) => s.plus(l.tax), dec(0));
        const costAmount = lines.reduce((s, l) => s.plus(l.cost), dec(0));
        // First reduce what is still owed on the sale; the rest goes back to the customer.
        const credit = minDecimal(total, maxDecimal(saleDue(sale), dec(0)));
        const refund = total.minus(credit);
        let refundMethodId: string | null = null;
        if (refund.gt(0)) {
          if (!input.refund) {
            throw fieldError("REFUND_DETAILS_REQUIRED", "refund.paymentMethodId", `Choose how the ${formatAmount(refund)} is paid back to the customer.`, {
              refundAmount: refund.toFixed(2),
            });
          }
          refundMethodId = (await activePaymentMethod(tx, input.refund.paymentMethodId, "refund.paymentMethodId")).id;
        }

        const returnNumber = await nextDocumentNumber(tx, "SALES_RETURN");
        const created = await tx.salesReturn.create({
          data: {
            returnNumber,
            saleId: sale.id,
            customerId: sale.customerId,
            reason: input.reason,
            notes: input.notes,
            totalAmount: total.toFixed(2),
            taxAmount: taxAmount.toFixed(2),
            costAmount: costAmount.toFixed(2),
            creditAmount: credit.toFixed(2),
            refundAmount: refund.toFixed(2),
            refundMethodId,
            refundReference: refund.gt(0) ? (input.refund?.reference ?? null) : null,
            idempotencyKey: input.idempotencyKey,
            createdById: ctx.user.id,
          },
          select: { id: true, returnNumber: true },
        });

        // Stock back in, in product-id order, at the cost each line left at.
        const reason = `${returnNumber} on ${sale.invoiceNumber}: ${input.reason}`;
        for (const line of [...lines].sort((a, b) => a.item.productId.localeCompare(b.item.productId))) {
          const returnItem = await tx.salesReturnItem.create({
            data: {
              returnId: created.id,
              saleItemId: line.item.id,
              productId: line.item.productId,
              quantity: line.quantity.toString(),
              lineTotal: line.value.toFixed(2),
              taxAmount: line.tax.toFixed(2),
              unitCost: line.item.unitCost.toString(),
              lineCost: line.cost.toFixed(2),
              condition: line.condition,
              locationId: line.location.id,
            },
            select: { id: true },
          });
          await applyMovement(tx, {
            productId: line.item.productId,
            locationId: line.location.id,
            type: "SALE_RETURN",
            quantity: line.quantity,
            unitCost: dec(line.item.unitCost),
            source: { salesReturnItemId: returnItem.id },
            reason,
            createdById: ctx.user.id,
          });
        }

        const money = {
          grandTotal: sale.grandTotal,
          paidAmount: sale.paidAmount,
          returnedAmount: dec(sale.returnedAmount).plus(total),
          refundedAmount: dec(sale.refundedAmount).plus(refund),
        };
        await tx.sale.update({
          where: { id: sale.id },
          data: {
            returnedAmount: money.returnedAmount.toFixed(2),
            refundedAmount: money.refundedAmount.toFixed(2),
            paymentStatus: salePaymentStatus(money),
          },
        });

        if (sale.customerId) {
          await postCustomerEntry(tx, {
            customerId: sale.customerId,
            type: "RETURN",
            amount: total,
            source: { salesReturnId: created.id },
            description: `Return ${returnNumber} on ${sale.invoiceNumber}`,
            createdById: ctx.user.id,
          });
          await postCustomerEntry(tx, {
            customerId: sale.customerId,
            type: "REFUND",
            amount: refund,
            source: { salesReturnId: created.id },
            description: `Refund for ${returnNumber}`,
            createdById: ctx.user.id,
          });
        }

        await recordAudit(tx, ctx, {
          action: "sale.returned",
          entityType: "SalesReturn",
          entityId: created.id,
          changes: {
            returnNumber,
            invoiceNumber: sale.invoiceNumber,
            customer: sale.customer?.name ?? null,
            total: total.toFixed(2),
            credit: credit.toFixed(2),
            refund: refund.toFixed(2),
            lines: lines.map((l) => ({ sku: l.item.sku, quantity: l.quantity.toString(), condition: l.condition })),
            reason: input.reason,
            ...(afterWindow ? { afterReturnWindow: true, daysAfterSale: age, windowDays } : {}),
          },
        });
        return { ...created, refundAmount: refund.toFixed(2), replayed: false };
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

async function findByIdempotencyKey(ctx: ServiceContext, key: string, db: Db = prisma): Promise<SavedSalesReturn | null> {
  const existing = await db.salesReturn.findUnique({
    where: { idempotencyKey: key },
    select: { id: true, returnNumber: true, createdById: true, refundAmount: true },
  });
  if (!existing) return null;
  if (existing.createdById !== ctx.user.id) throw new ConflictError("This form was already submitted by another user. Reload the page.");
  return { id: existing.id, returnNumber: existing.returnNumber, refundAmount: existing.refundAmount.toFixed(2), replayed: true };
}

// ── Reading ─────────────────────────────────────────────────────────────────

function localDayStart(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return zonedMidnight(y, m, d, timeZone);
}

export async function listSalesReturns(user: PermissionSubject, query: SalesReturnListQuery) {
  requirePermission(user, "sales.view");
  const { localization } = await getAllSettings();
  const and: Prisma.SalesReturnWhereInput[] = [];
  if (query.customerId) and.push({ customerId: query.customerId });
  if (query.from) and.push({ createdAt: { gte: localDayStart(query.from, localization.timezone) } });
  if (query.to) and.push({ createdAt: { lt: localDayStart(addDays(query.to, 1), localization.timezone) } });
  for (const token of searchTokens(query.q)) {
    and.push({
      OR: [
        { returnNumber: { contains: token.toUpperCase() } },
        { reason: { contains: token, mode: "insensitive" } },
        { sale: { invoiceNumber: { contains: token.toUpperCase() } } },
        { customer: { name: { contains: token, mode: "insensitive" } } },
      ],
    });
  }
  const where: Prisma.SalesReturnWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.salesReturn.findMany({
      where,
      select: {
        id: true,
        returnNumber: true,
        reason: true,
        totalAmount: true,
        refundAmount: true,
        createdAt: true,
        sale: { select: { id: true, invoiceNumber: true, walkInName: true } },
        customer: { select: { id: true, name: true } },
        refundMethod: { select: { name: true } },
        createdBy: { select: { fullName: true } },
        _count: { select: { items: true } },
      },
      orderBy: [{ createdAt: "desc" }, { returnNumber: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.salesReturn.count({ where }),
  ]);
  return { rows, total, page: query.page, pageSize: query.pageSize };
}
export type SalesReturnListRow = Awaited<ReturnType<typeof listSalesReturns>>["rows"][number];

export async function getSalesReturn(user: PermissionSubject, id: string) {
  requirePermission(user, "sales.view");
  const row = await prisma.salesReturn.findUnique({
    where: { id },
    include: {
      sale: { select: { id: true, invoiceNumber: true, soldAt: true, walkInName: true, walkInPhone: true, pricesIncludeTax: true } },
      customer: { select: { id: true, code: true, name: true, phone: true } },
      refundMethod: { select: { name: true } },
      createdBy: { select: { fullName: true } },
      items: {
        orderBy: { saleItem: { sortOrder: "asc" } },
        include: { saleItem: { select: { productName: true, sku: true, unit: true, unitPrice: true } }, location: { select: { name: true } } },
      },
    },
  });
  if (!row) throw new NotFoundError("Customer return");
  const showCost = can(user, "products.view_cost");
  const { idempotencyKey: _key, costAmount, ...rest } = row;
  void _key;
  return {
    ...rest,
    costAmount: showCost ? costAmount : null,
    items: row.items.map(({ unitCost, lineCost, ...item }) => ({ ...item, unitCost: showCost ? unitCost : null, lineCost: showCost ? lineCost : null })),
  };
}
export type SalesReturnDetail = Awaited<ReturnType<typeof getSalesReturn>>;

/** What can still be returned from a sale, per line (for the return form). */
export async function getReturnableSale(user: PermissionSubject, saleId: string) {
  requirePermission(user, "returns.sales");
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      soldAt: true,
      grandTotal: true,
      paidAmount: true,
      returnedAmount: true,
      refundedAmount: true,
      walkInName: true,
      customer: { select: { id: true, name: true } },
      payments: { orderBy: { receivedAt: "asc" }, select: { paymentMethodId: true, amount: true } },
      items: { orderBy: { sortOrder: "asc" }, include: { product: { select: { allowFractionalQty: true, archivedAt: true } } } },
    },
  });
  if (!sale) throw new NotFoundError("Sale");
  const returned = new Map(
    (
      await prisma.salesReturnItem.groupBy({
        by: ["saleItemId"],
        where: { saleItemId: { in: sale.items.map((i) => i.id) } },
        _sum: { quantity: true, lineTotal: true, taxAmount: true, lineCost: true },
      })
    ).map((r) => [r.saleItemId, r._sum]),
  );
  const { sales, localization } = await getAllSettings();
  return {
    id: sale.id,
    invoiceNumber: sale.invoiceNumber,
    status: sale.status,
    soldAt: sale.soldAt,
    customerName: sale.customer?.name ?? sale.walkInName ?? null,
    customerId: sale.customer?.id ?? null,
    due: maxDecimal(saleDue(sale), dec(0)).toFixed(2),
    /** The method most of the bill was paid with: the usual way to refund. */
    usualRefundMethodId: [...sale.payments].sort((a, b) => dec(b.amount).comparedTo(dec(a.amount)))[0]?.paymentMethodId ?? null,
    windowDays: sales.returnWindowDays,
    windowOpen: returnWindowOpen(sale.soldAt, sales.returnWindowDays, localization.timezone),
    mayOverrideWindow: can(user, "sales.void"),
    lines: sale.items.map((item) => {
      const r = returned.get(item.id);
      const already = { quantity: dec(r?.quantity ?? 0), value: dec(r?.lineTotal ?? 0), tax: dec(r?.taxAmount ?? 0), cost: dec(r?.lineCost ?? 0) };
      return {
        saleItemId: item.id,
        productId: item.productId,
        productName: item.productName,
        sku: item.sku,
        unit: item.unit,
        allowFractionalQty: item.product.allowFractionalQty,
        archived: item.product.archivedAt !== null,
        sold: dec(item.quantity).toString(),
        returned: already.quantity.toString(),
        remaining: dec(item.quantity).minus(already.quantity).toString(),
        unitPrice: dec(item.unitPrice).toFixed(2),
        lineTotal: dec(item.lineTotal).toFixed(2),
        taxAmount: dec(item.taxAmount).toFixed(2),
        /** For the form's preview only (no cost is sent: lineCost is used server-side). */
        valueLeft: dec(item.lineTotal).minus(already.value).toFixed(2),
        taxLeft: dec(item.taxAmount).minus(already.tax).toFixed(2),
        returnedValue: already.value.toFixed(2),
      };
    }),
  };
}
export type ReturnableSale = Awaited<ReturnType<typeof getReturnableSale>>;
