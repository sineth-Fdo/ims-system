import "server-only";
import { prisma, type Db, type TxClient } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { withDbRetry } from "@/lib/db-errors";
import { BusinessRuleError, ConflictError, NotFoundError } from "@/lib/errors";
import { can, requirePermission, type PermissionSubject } from "@/lib/permissions";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { dec, formatAmount, roundMoney, type Decimal } from "@/lib/money";
import { addDays, dayRange, localDateString, zonedMidnight } from "@/lib/dates";
import { normalizePartNumber, normalizePhone, searchTokens } from "@/lib/catalog/normalize";
import { isWholeNumber, type ReasonInput } from "@/lib/validations/common";
import { computeSaleTotals, discountLimitViolations, salePaymentStatus, saleTotalsProblems, type SaleTotalsInput } from "@/lib/sales/totals";
import type { SaleCreateInput, SaleListQuery } from "@/lib/validations/sales";
import { applyMovement, lockLevels } from "@/repositories/inventory.repository";
import { recordAudit } from "./audit.service";
import { nextDocumentNumber } from "./document-number.service";
import { getStockLocations, productSearchSql } from "./inventory.service";
import { getAllSettings, getSetting } from "./settings.service";
import { getTaxContext } from "./tax-rate.service";

/**
 * Sales at the till (BUSINESS_RULES SAL-01..15, docs/DATABASE_DESIGN.md §3.8).
 *
 * Completing a sale is one transaction (SAL-03): it either does everything (invoice number,
 * stock out at average cost, the cost snapshot, lines, payments, audit) or nothing.
 *
 *   * Prices: the browser sends products, quantities, discounts and payments only. The server
 *     loads each product's current selling price and tax rate and computes every total (SAL-01).
 *     If the total the cashier showed the customer differs (a price changed meanwhile), the sale is
 *     refused rather than charging a surprise amount.
 *   * Stock: every line is checked before anything is written; the response lists all short
 *     products (SAL-02). The level rows stay locked until commit, so two tills can never sell the
 *     same last unit (docs/DATABASE_DESIGN.md §6).
 *   * Cost: each line copies the average cost it leaves at (SAL-06). Later price or cost changes
 *     never alter a past sale.
 *   * Payments: Phase 5 sales are paid in full (credit sales arrive with customer accounts). Cash
 *     may be handed over in excess; the change is recorded (SAL-08).
 *   * Repeats: a second submit with the same idempotency key returns the first sale (SAL-04).
 *
 * Locks, always in this order: products (share, by id) → inventory levels (by product id). Voids
 * and returns lock the sale row first.
 *
 * Cost visibility: sale costs and profit are shown only to users with products.view_cost.
 */

const TX_OPTIONS = { maxWait: 5_000, timeout: 30_000 };

const fieldError = (code: string, field: string, message: string, details: Record<string, unknown> = {}) =>
  new BusinessRuleError(code, message, { ...details, fieldErrors: { [field]: [message] } });

const lineError = (index: number, code: string, message: string, field = "quantity") => fieldError(code, `lines.${index}.${field}`, message);

const byProductId = <T extends { productId: string }>(a: T, b: T) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0);

export type SavedSale = { id: string; invoiceNumber: string; grandTotal: string; changeAmount: string; replayed: boolean };

// ── Completing a sale ───────────────────────────────────────────────────────

export async function createSale(ctx: ServiceContext, input: SaleCreateInput): Promise<SavedSale> {
  requirePermission(ctx.user, "sales.create");
  const replay = await findByIdempotencyKey(ctx, input.idempotencyKey);
  if (replay) return replay;
  await consumeRateLimit(`sale:${ctx.user.id}`, RATE_LIMITS.salesDocuments);
  const [{ main }, settings] = await Promise.all([getStockLocations(), getAllSettings()]);
  const { branchId } = await prisma.inventoryLocation.findUniqueOrThrow({ where: { id: main.id }, select: { branchId: true } });
  const mayOverride = can(ctx.user, "sales.discount_override");

  try {
    return await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        // Identical submits queue here; the second one finds the first one's sale.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 0))`;
        const again = await findByIdempotencyKey(ctx, input.idempotencyKey, tx);
        if (again) return again;

        const customer = input.customerId ? await checkCustomer(tx, input.customerId) : null;

        // Products are share-locked in id order: a price or status change waits for this sale.
        const ids = input.lines.map((l) => l.productId);
        await tx.$queryRaw`SELECT id FROM product WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR SHARE`;
        const products = new Map(
          (
            await tx.product.findMany({
              where: { id: { in: ids } },
              select: { id: true, sku: true, name: true, unit: true, allowFractionalQty: true, sellingPrice: true, status: true, archivedAt: true, taxRateId: true },
            })
          ).map((p) => [p.id, p]),
        );
        const lines = input.lines.map((line, index) => {
          const product = products.get(line.productId);
          if (!product) throw lineError(index, "PRODUCT_NOT_FOUND", "This product no longer exists.", "productId");
          if (product.archivedAt || product.status !== "ACTIVE") {
            throw lineError(index, "PRODUCT_NOT_SELLABLE", `"${product.name}" is ${product.archivedAt ? "archived" : "inactive"} and can't be sold.`, "productId");
          }
          if (dec(product.sellingPrice).lte(0)) {
            throw lineError(index, "PRICE_NOT_SET", `"${product.name}" has no selling price. Set its price before selling it.`, "productId");
          }
          if (!product.allowFractionalQty && !isWholeNumber(line.quantity)) {
            throw lineError(index, "WHOLE_UNITS_ONLY", `"${product.name}" is sold in whole ${product.unit}.`);
          }
          return { index, line, product, quantity: dec(line.quantity) };
        });

        // Totals from the server's own prices and tax rates.
        const tax = await getTaxContext(tx);
        const totalsInput: SaleTotalsInput = {
          lines: lines.map(({ line, product }) => ({ quantity: line.quantity, unitPrice: product.sellingPrice, discount: line.discount, taxRate: tax.rateFor(product.taxRateId) })),
          discountAmount: input.discountAmount,
          pricesIncludeTax: tax.pricesIncludeTax,
        };
        for (const problem of saleTotalsProblems(totalsInput)) {
          if (problem.kind === "line_discount") throw lineError(problem.index, "DISCOUNT_TOO_LARGE", "The discount is more than the line's value.", "discount");
          throw fieldError("DISCOUNT_TOO_LARGE", "discountAmount", "The discount is more than the bill's total.");
        }
        const totals = computeSaleTotals(totalsInput);
        if (input.expectedTotal !== null && !dec(input.expectedTotal).eq(totals.grandTotal)) {
          throw new BusinessRuleError(
            "PRICES_CHANGED",
            `The total is now ${formatAmount(totals.grandTotal)}, not ${formatAmount(input.expectedTotal)}: a price or tax rate changed. Check the bill with the customer and try again.`,
            { grandTotal: totals.grandTotal.toFixed(2) },
          );
        }

        // SAL-05: larger discounts need a manager.
        const overLimit = discountLimitViolations(totalsInput, settings.sales.maxDiscountPercent);
        if (overLimit.length && !mayOverride) {
          const message = `Discounts above ${settings.sales.maxDiscountPercent}% need a manager.`;
          const billOnly = overLimit.every((i) => dec(input.lines[i].discount ?? 0).isZero());
          throw new BusinessRuleError("DISCOUNT_LIMIT", message, {
            maxPercent: settings.sales.maxDiscountPercent,
            fieldErrors: billOnly ? { discountAmount: [message] } : Object.fromEntries(overLimit.map((i) => [`lines.${i}.discount`, [message]])),
          });
        }

        const payments = await checkPayments(tx, input.payments, totals.grandTotal);

        // SAL-02: check every line against the stock, holding the rows until commit.
        const levels = await lockLevels(tx, ids, main.id);
        const short = lines.filter(({ product, quantity }) => (levels.get(product.id)?.quantity ?? dec(0)).lt(quantity));
        if (short.length) {
          const available = (id: string) => (levels.get(id)?.quantity ?? dec(0)).toString();
          throw new BusinessRuleError(
            "INSUFFICIENT_STOCK",
            short.length === 1
              ? `Only ${available(short[0].product.id)} ${short[0].product.unit} of "${short[0].product.name}" in stock.`
              : `${short.length} products don't have enough stock: ${short.map((s) => `"${s.product.name}" (${available(s.product.id)} left)`).join(", ")}.`,
            {
              shortages: short.map((s) => ({ productId: s.product.id, name: s.product.name, available: available(s.product.id), requested: s.quantity.toString() })),
              fieldErrors: Object.fromEntries(short.map((s) => [`lines.${s.index}.quantity`, [`Only ${available(s.product.id)} in stock`]])),
            },
          );
        }

        // The cost each line leaves at: the locked average cost, which can't change before commit.
        const costed = lines.map((l, i) => {
          const unitCost = levels.get(l.product.id)!.averageCost;
          return { ...l, totals: totals.lines[i], unitCost, lineCost: roundMoney(l.quantity.times(unitCost)) };
        });
        const costTotal = costed.reduce((s, l) => s.plus(l.lineCost), dec(0));
        const paidAmount = payments.reduce((s, p) => s.plus(p.amount), dec(0));
        const changeAmount = payments.reduce((s, p) => s.plus(p.change), dec(0));

        const invoiceNumber = await nextDocumentNumber(tx, "SALE");
        const sale = await tx.sale.create({
          data: {
            invoiceNumber,
            branchId,
            locationId: main.id,
            customerId: customer?.id ?? null,
            walkInName: customer ? null : input.walkInName,
            walkInPhone: customer ? null : normalizePhone(input.walkInPhone),
            subtotal: totals.subtotal.toFixed(2),
            discountAmount: totals.discountAmount.toFixed(2),
            discountTotal: totals.discountTotal.toFixed(2),
            taxTotal: totals.taxTotal.toFixed(2),
            grandTotal: totals.grandTotal.toFixed(2),
            pricesIncludeTax: tax.pricesIncludeTax,
            costTotal: costTotal.toFixed(2),
            paidAmount: paidAmount.toFixed(2),
            paymentStatus: salePaymentStatus({ grandTotal: totals.grandTotal, paidAmount, returnedAmount: 0, refundedAmount: 0 }),
            currency: settings.localization.currency,
            notes: input.notes,
            idempotencyKey: input.idempotencyKey,
            soldById: ctx.user.id,
          },
          select: { id: true },
        });
        const items = await tx.saleItem.createManyAndReturn({
          data: costed.map((l) => ({
            saleId: sale.id,
            productId: l.product.id,
            productName: l.product.name,
            sku: l.product.sku,
            unit: l.product.unit,
            quantity: l.quantity.toString(),
            unitPrice: dec(l.product.sellingPrice).toFixed(2),
            grossAmount: l.totals.gross.toFixed(2),
            discountAmount: l.totals.discount.toFixed(2),
            billDiscountShare: l.totals.billDiscountShare.toFixed(2),
            taxRate: l.totals.taxRate.toFixed(2),
            taxAmount: l.totals.taxAmount.toFixed(2),
            lineTotal: l.totals.lineTotal.toFixed(2),
            unitCost: l.unitCost.toString(),
            lineCost: l.lineCost.toFixed(2),
            sortOrder: l.index,
          })),
          select: { id: true, productId: true },
        });
        const itemId = new Map(items.map((i) => [i.productId, i.id]));

        // Stock out, line by line in product-id order (the lock order used everywhere).
        const reason = `${invoiceNumber}${customer ? ` · ${customer.name}` : ""}`;
        for (const l of [...costed].sort((a, b) => byProductId({ productId: a.product.id }, { productId: b.product.id }))) {
          const applied = await applyMovement(tx, {
            productId: l.product.id,
            locationId: main.id,
            type: "SALE",
            quantity: l.quantity,
            source: { saleItemId: itemId.get(l.product.id)! },
            reason,
            createdById: ctx.user.id,
          });
          // The level was locked above, so the cost can't have moved. Guard the snapshot anyway.
          if (!applied.unitCost.eq(l.unitCost)) throw new ConflictError("Stock costs changed while the sale was being saved. Please try again.");
        }

        if (payments.length) {
          await tx.salePayment.createMany({
            data: payments.map((p) => ({
              saleId: sale.id,
              paymentMethodId: p.methodId,
              amount: p.amount.toFixed(2),
              tenderedAmount: p.tendered?.toFixed(2) ?? null,
              changeAmount: p.change.toFixed(2),
              reference: p.reference,
              receivedById: ctx.user.id,
            })),
          });
        }

        // Selling below cost is allowed (SAL-05) but recorded, so the owner can review it.
        const belowCost = costed.filter((l) => l.totals.lineTotal.minus(l.totals.taxAmount).lt(l.lineCost)).map((l) => l.product.sku);
        await recordAudit(tx, ctx, {
          action: "sale.completed",
          entityType: "Sale",
          entityId: sale.id,
          changes: {
            invoiceNumber,
            customerId: customer?.id ?? null,
            lines: lines.length,
            grandTotal: totals.grandTotal.toFixed(2),
            discountTotal: totals.discountTotal.toFixed(2),
            ...(overLimit.length ? { discountAboveLimit: true, maxDiscountPercent: settings.sales.maxDiscountPercent } : {}),
            ...(belowCost.length ? { soldBelowCost: belowCost } : {}),
            payments: payments.map((p) => ({ method: p.methodName, amount: p.amount.toFixed(2) })),
          },
        });
        return { id: sale.id, invoiceNumber, grandTotal: totals.grandTotal.toFixed(2), changeAmount: changeAmount.toFixed(2), replayed: false };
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

async function checkCustomer(db: Db, customerId: string) {
  const customer = await db.customer.findUnique({ where: { id: customerId }, select: { id: true, name: true, isActive: true } });
  if (!customer) throw fieldError("CUSTOMER_NOT_FOUND", "customerId", "This customer no longer exists.");
  if (!customer.isActive) throw fieldError("CUSTOMER_INACTIVE", "customerId", `${customer.name} is inactive. Reactivate the customer or sell as a walk-in.`);
  return customer;
}

type CheckedPayment = { methodId: string; methodName: string; amount: Decimal; tendered: Decimal | null; change: Decimal; reference: string | null };

/**
 * SAL-07, SAL-08: the payments must cover the bill exactly (Phase 5 has no credit sales). Only cash
 * may be handed over in excess; the difference is the change.
 */
async function checkPayments(db: Db, payments: SaleCreateInput["payments"], grandTotal: Decimal): Promise<CheckedPayment[]> {
  const methods = new Map(
    (await db.paymentMethod.findMany({ where: { id: { in: payments.map((p) => p.paymentMethodId) } }, select: { id: true, name: true, kind: true, isActive: true } })).map((m) => [
      m.id,
      m,
    ]),
  );
  const checked = payments.map((p, i) => {
    const method = methods.get(p.paymentMethodId);
    if (!method || !method.isActive) throw fieldError("PAYMENT_METHOD_INACTIVE", `payments.${i}.paymentMethodId`, "Choose an active payment method.");
    const amount = dec(p.amount);
    const tendered = p.tendered !== null ? dec(p.tendered) : null;
    if (tendered && method.kind !== "CASH") {
      throw fieldError("CHANGE_CASH_ONLY", `payments.${i}.tendered`, `Change can only be given for cash, not ${method.name.toLowerCase()}.`);
    }
    if (tendered && tendered.lt(amount)) throw fieldError("TENDERED_TOO_LOW", `payments.${i}.tendered`, "The amount handed over is less than this payment.");
    return { methodId: method.id, methodName: method.name, amount, tendered, change: tendered ? tendered.minus(amount) : dec(0), reference: p.reference };
  });
  const paid = checked.reduce((s, p) => s.plus(p.amount), dec(0));
  if (!paid.eq(grandTotal)) {
    throw new BusinessRuleError(
      paid.lt(grandTotal) ? "PAYMENT_SHORT" : "PAYMENT_TOO_MUCH",
      paid.lt(grandTotal)
        ? `The payments cover ${formatAmount(paid)} of ${formatAmount(grandTotal)}. Take the rest before completing the sale.`
        : `The payments add up to ${formatAmount(paid)}, more than the bill (${formatAmount(grandTotal)}). Enter cash handed over in excess as the amount received, so the change is worked out.`,
      { grandTotal: grandTotal.toFixed(2), paid: paid.toFixed(2) },
    );
  }
  return checked;
}

async function findByIdempotencyKey(ctx: ServiceContext, key: string, db: Db = prisma): Promise<SavedSale | null> {
  const existing = await db.sale.findUnique({
    where: { idempotencyKey: key },
    select: { id: true, invoiceNumber: true, soldById: true, grandTotal: true, payments: { select: { changeAmount: true } } },
  });
  if (!existing) return null;
  if (existing.soldById !== ctx.user.id) throw new ConflictError("This sale was already submitted by another user. Start a new sale.");
  const change = existing.payments.reduce((s, p) => s.plus(dec(p.changeAmount)), dec(0));
  return { id: existing.id, invoiceNumber: existing.invoiceNumber, grandTotal: existing.grandTotal.toFixed(2), changeAmount: change.toFixed(2), replayed: true };
}

// ── Voiding ─────────────────────────────────────────────────────────────────

/**
 * SAL-09, SAL-12: cancel a sale made today, as if it never happened. The stock comes back at the
 * exact cost it left at (one SALE_VOID row per line, pointing at the SALE row it reverses) and the
 * customer gets their money back. Older sales, and sales with returns, are corrected with a return,
 * so a closed day's takings never change after the cash was counted.
 */
export async function voidSale(ctx: ServiceContext, id: string, input: ReasonInput): Promise<{ id: string; invoiceNumber: string; replayed: boolean }> {
  requirePermission(ctx.user, "sales.void");
  await consumeRateLimit(`sale:${ctx.user.id}`, RATE_LIMITS.salesDocuments);
  const localization = await getSetting("localization");

  return withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const sale = await lockSale(tx, id);
      if (sale.status === "VOIDED") return { id, invoiceNumber: sale.invoiceNumber, replayed: true };
      if (await tx.salesReturn.count({ where: { saleId: id } })) {
        throw new BusinessRuleError("SALE_HAS_RETURNS", `${sale.invoiceNumber} has returns, so it can't be voided. Take a return for the rest of the goods instead.`);
      }
      if (localDateString(sale.soldAt, localization.timezone) !== localDateString(new Date(), localization.timezone)) {
        throw new BusinessRuleError("VOID_PERIOD_CLOSED", `Only today's sales can be voided. ${sale.invoiceNumber} is from an earlier day: take a customer return instead.`);
      }

      const items = await tx.saleItem.findMany({
        where: { saleId: id },
        orderBy: { productId: "asc" },
        include: { product: { select: { name: true, archivedAt: true } }, stockTransactions: { where: { type: "SALE" }, select: { id: true } } },
      });
      for (const item of items) {
        if (item.product.archivedAt) {
          throw new BusinessRuleError("PRODUCT_ARCHIVED", `"${item.product.name}" was archived after the sale. Restore it before voiding, so its stock can come back.`);
        }
      }
      const reason = `Void ${sale.invoiceNumber}: ${input.reason}`;
      for (const item of items) {
        await applyMovement(tx, {
          productId: item.productId,
          locationId: sale.locationId,
          type: "SALE_VOID",
          quantity: dec(item.quantity),
          unitCost: dec(item.unitCost),
          source: { saleItemId: item.id },
          reversalOfId: item.stockTransactions[0]?.id,
          reason,
          createdById: ctx.user.id,
        });
      }
      await tx.sale.update({ where: { id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: ctx.user.id, voidReason: input.reason } });
      await recordAudit(tx, ctx, {
        action: "sale.voided",
        entityType: "Sale",
        entityId: id,
        changes: { invoiceNumber: sale.invoiceNumber, grandTotal: sale.grandTotal, refunded: sale.paidAmount, reason: input.reason },
      });
      return { id, invoiceNumber: sale.invoiceNumber, replayed: false };
    }, TX_OPTIONS),
  );
}

type LockedSale = {
  id: string;
  invoiceNumber: string;
  status: "COMPLETED" | "VOIDED";
  soldAt: Date;
  locationId: string;
  customerId: string | null;
  grandTotal: string;
  paidAmount: string;
  returnedAmount: string;
  refundedAmount: string;
};

/** Lock a sale for the rest of the transaction (voids and returns of one sale take turns). */
export async function lockSale(tx: TxClient, id: string): Promise<LockedSale> {
  const rows = await tx.$queryRaw<LockedSale[]>`
    SELECT id::text AS id, invoice_number AS "invoiceNumber", status::text AS status, sold_at AS "soldAt",
           location_id::text AS "locationId", customer_id::text AS "customerId", grand_total::text AS "grandTotal",
           paid_amount::text AS "paidAmount", returned_amount::text AS "returnedAmount", refunded_amount::text AS "refundedAmount"
      FROM sale WHERE id = ${id}::uuid FOR UPDATE`;
  if (!rows[0]) throw new NotFoundError("Sale");
  return rows[0];
}

/** Whether a sale can still be voided today (for showing the button; the service re-checks). */
export function canVoidSale(sale: { status: string; soldAt: Date; returnCount: number }, timeZone: string, now = new Date()) {
  return sale.status === "COMPLETED" && sale.returnCount === 0 && localDateString(sale.soldAt, timeZone) === localDateString(now, timeZone);
}

// ── Till product search ─────────────────────────────────────────────────────

export type SaleLookupRow = {
  id: string;
  sku: string;
  name: string;
  brand: string | null;
  partNumber: string | null;
  unit: string;
  allowFractionalQty: boolean;
  sellingPrice: string;
  /** Percent charged on this product right now (0 when tax is off). */
  taxRate: string;
  /** Sellable stock (shop floor). */
  stock: string;
  /** False when the product can't be sold (inactive, archived or without a price). */
  sellable: boolean;
  /** Average cost, only for users who may see costs (for the below-cost warning). */
  averageCost: string | null;
  /** The search was this product's SKU, barcode or part number (a scan: add it straight away). */
  exact: boolean;
};

/**
 * Products for the till: search by words (name, SKU, brand, part numbers, and vehicles the part
 * fits), a scanned barcode, or load given ids (to refresh a saved cart). Exact SKU, barcode and part
 * number matches come first, then products in stock.
 */
export async function lookupSaleProducts(user: PermissionSubject, { q, ids }: { q?: string; ids: string[] }): Promise<SaleLookupRow[]> {
  requirePermission(user, "sales.create");
  const term = q?.trim() ?? "";
  const tokens = productSearchSql(term, { vehicles: true });
  if (!ids.length && !tokens.length) return [];
  const [{ main }, tax] = await Promise.all([getStockLocations(), getTaxContext()]);
  const showCost = can(user, "products.view_cost");
  const where = ids.length
    ? Prisma.sql`p.id = ANY(${ids}::uuid[])`
    : Prisma.sql`p.archived_at IS NULL AND p.status = 'ACTIVE' AND ((${Prisma.join(tokens, " AND ")}) OR p.barcode = ${term})`;
  const partNo = normalizePartNumber(term);
  const rows = await prisma.$queryRaw<
    {
      id: string;
      sku: string;
      name: string;
      brand: string | null;
      partNumber: string | null;
      unit: string;
      allowFractionalQty: boolean;
      sellingPrice: string;
      taxRateId: string | null;
      stock: string;
      status: string;
      archived: boolean;
      averageCost: string | null;
      exact: boolean;
    }[]
  >`
    SELECT p.id::text AS id, p.sku, p.name, b.name AS brand, p.manufacturer_part_number AS "partNumber", p.unit,
           p.allow_fractional_qty AS "allowFractionalQty", p.selling_price::text AS "sellingPrice", p.tax_rate_id::text AS "taxRateId",
           coalesce(m.quantity, 0)::text AS stock, p.status::text AS status, p.archived_at IS NOT NULL AS archived,
           m.average_cost::text AS "averageCost",
           coalesce(p.sku = ${term.toUpperCase()} OR p.barcode = ${term} OR (${partNo} <> '' AND p.mpn_normalized = ${partNo}), false) AS exact
      FROM product p
      LEFT JOIN brand b ON b.id = p.brand_id
      LEFT JOIN inventory_level m ON m.product_id = p.id AND m.location_id = ${main.id}::uuid
     WHERE ${where}
     ORDER BY exact DESC,
              (coalesce(m.quantity, 0) > 0) DESC, p.name, p.sku
     LIMIT ${ids.length ? ids.length : 20}`;
  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    name: r.name,
    brand: r.brand,
    partNumber: r.partNumber,
    unit: r.unit,
    allowFractionalQty: r.allowFractionalQty,
    sellingPrice: dec(r.sellingPrice).toFixed(2),
    taxRate: tax.rateFor(r.taxRateId).toString(),
    stock: dec(r.stock).toString(),
    sellable: r.status === "ACTIVE" && !r.archived && dec(r.sellingPrice).gt(0),
    averageCost: showCost && r.averageCost !== null ? dec(r.averageCost).toString() : null,
    exact: r.exact,
  }));
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** The instant a shop-local calendar day (YYYY-MM-DD) starts. */
function localDayStart(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return zonedMidnight(y, m, d, timeZone);
}

function saleWhere(query: SaleListQuery, timeZone: string): Prisma.SaleWhereInput {
  const and: Prisma.SaleWhereInput[] = [];
  if (query.status) and.push({ status: query.status });
  if (query.customerId) and.push({ customerId: query.customerId });
  if (query.soldById) and.push({ soldById: query.soldById });
  if (query.from) and.push({ soldAt: { gte: localDayStart(query.from, timeZone) } });
  if (query.to) and.push({ soldAt: { lt: localDayStart(addDays(query.to, 1), timeZone) } });
  for (const token of searchTokens(query.q)) {
    const phone = normalizePhone(token);
    and.push({
      OR: [
        { invoiceNumber: { contains: token.toUpperCase() } },
        { customer: { name: { contains: token, mode: "insensitive" } } },
        { customer: { code: { contains: token, mode: "insensitive" } } },
        { walkInName: { contains: token, mode: "insensitive" } },
        ...(phone ? [{ walkInPhone: { contains: phone } }, { customer: { phone: { contains: phone } } }] : []),
        { items: { some: { OR: [{ sku: { contains: token.toUpperCase() } }, { productName: { contains: token, mode: "insensitive" } }] } } },
      ],
    });
  }
  return { AND: and };
}

export async function listSales(user: PermissionSubject, query: SaleListQuery) {
  requirePermission(user, "sales.view");
  const localization = await getSetting("localization");
  const where = saleWhere(query, localization.timezone);
  const [rows, total, summary] = await Promise.all([
    prisma.sale.findMany({
      where,
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        soldAt: true,
        grandTotal: true,
        returnedAmount: true,
        paymentStatus: true,
        walkInName: true,
        customer: { select: { id: true, name: true } },
        soldBy: { select: { fullName: true } },
        payments: { select: { paymentMethod: { select: { name: true } } } },
        _count: { select: { items: true, returns: true } },
      },
      orderBy: [{ soldAt: "desc" }, { invoiceNumber: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.sale.count({ where }),
    prisma.sale.aggregate({ where: { AND: [where, { status: "COMPLETED" }] }, _sum: { grandTotal: true, returnedAmount: true }, _count: true }),
  ]);
  return {
    rows: rows.map(({ payments, ...r }) => ({ ...r, paymentMethods: [...new Set(payments.map((p) => p.paymentMethod.name))] })),
    total,
    page: query.page,
    pageSize: query.pageSize,
    /** Completed sales matching the filters (voided ones excluded). */
    summary: {
      count: summary._count,
      total: (summary._sum.grandTotal ?? dec(0)).toString(),
      returned: (summary._sum.returnedAmount ?? dec(0)).toString(),
      net: dec(summary._sum.grandTotal ?? 0).minus(dec(summary._sum.returnedAmount ?? 0)).toFixed(2),
    },
  };
}
export type SaleListRow = Awaited<ReturnType<typeof listSales>>["rows"][number];

export async function getSale(user: PermissionSubject, id: string) {
  requirePermission(user, "sales.view");
  const sale = await prisma.sale.findUnique({
    where: { id },
    include: {
      customer: { select: { id: true, code: true, name: true, phone: true, address: true } },
      location: { select: { name: true } },
      soldBy: { select: { fullName: true } },
      voidedBy: { select: { fullName: true } },
      items: { orderBy: { sortOrder: "asc" } },
      payments: { orderBy: { receivedAt: "asc" }, include: { paymentMethod: { select: { name: true, kind: true } } } },
      returns: {
        orderBy: { createdAt: "asc" },
        select: { id: true, returnNumber: true, createdAt: true, totalAmount: true, refundAmount: true, reason: true, refundMethod: { select: { name: true } } },
      },
    },
  });
  if (!sale) throw new NotFoundError("Sale");
  const returned = await prisma.salesReturnItem.groupBy({
    by: ["saleItemId"],
    where: { saleItemId: { in: sale.items.map((i) => i.id) } },
    _sum: { quantity: true, lineTotal: true, taxAmount: true, lineCost: true },
  });
  const returnedBy = new Map(returned.map((r) => [r.saleItemId, r._sum]));
  const showCost = can(user, "products.view_cost");
  const { idempotencyKey: _key, costTotal, ...rest } = sale;
  void _key; // the till's internal token: never sent back
  return {
    ...rest,
    costTotal: showCost ? costTotal : null,
    items: sale.items.map(({ unitCost, lineCost, ...item }) => {
      const r = returnedBy.get(item.id);
      return {
        ...item,
        unitCost: showCost ? unitCost : null,
        lineCost: showCost ? lineCost : null,
        returnedQuantity: (r?.quantity ?? dec(0)).toString(),
        returnedValue: (r?.lineTotal ?? dec(0)).toString(),
        returnedTax: (r?.taxAmount ?? dec(0)).toString(),
        returnedCost: showCost ? (r?.lineCost ?? dec(0)).toString() : null,
      };
    }),
    changeAmount: sale.payments.reduce((s, p) => s.plus(dec(p.changeAmount)), dec(0)).toFixed(2),
  };
}
export type SaleDetail = Awaited<ReturnType<typeof getSale>>;

/** Today's takings for the dashboard (shop timezone). Profit only with reports.financial. */
export async function getSalesToday(user: PermissionSubject) {
  requirePermission(user, "sales.view");
  const localization = await getSetting("localization");
  const { start, end } = dayRange(new Date(), localization.timezone);
  const [sales, returns] = await Promise.all([
    prisma.sale.aggregate({
      where: { status: "COMPLETED", soldAt: { gte: start, lt: end } },
      _sum: { grandTotal: true, taxTotal: true, costTotal: true },
      _count: true,
    }),
    prisma.salesReturn.aggregate({ where: { createdAt: { gte: start, lt: end } }, _sum: { totalAmount: true, taxAmount: true, costAmount: true }, _count: true }),
  ]);
  const gross = dec(sales._sum.grandTotal ?? 0);
  const returned = dec(returns._sum.totalAmount ?? 0);
  const profit = gross
    .minus(dec(sales._sum.taxTotal ?? 0))
    .minus(dec(sales._sum.costTotal ?? 0))
    .minus(returned.minus(dec(returns._sum.taxAmount ?? 0)).minus(dec(returns._sum.costAmount ?? 0)));
  return {
    count: sales._count,
    total: gross.toFixed(2),
    returns: returns._count,
    returned: returned.toFixed(2),
    net: gross.minus(returned).toFixed(2),
    /** Revenue (without tax) − cost of goods sold, returns netted. Null without reports.financial. */
    grossProfit: can(user, "reports.financial") ? profit.toFixed(2) : null,
  };
}
