import "server-only";
import { prisma, type Db } from "@/lib/prisma";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError, fieldConflict, NotFoundError } from "@/lib/errors";
import { canAny, requirePermission, type PermissionSubject } from "@/lib/permissions";
import { dec, type Decimal } from "@/lib/money";
import type { TaxRateInput } from "@/lib/validations/sales";
import { diffChanges, recordAudit } from "./audit.service";
import { getSetting } from "./settings.service";

/**
 * Sales tax rates (BUSINESS_RULES SAL-10). Tax is charged only while the `tax` setting is on.
 * A product uses its own rate if it has an active one, otherwise the default rate, otherwise 0.
 * Each sale line copies the rate it used, so editing a rate (a VAT change) only affects new sales.
 */

export async function listTaxRates(user: PermissionSubject, opts: { includeInactive?: boolean } = {}) {
  // Settings show every rate; the product form needs the active ones.
  if (opts.includeInactive) requirePermission(user, "settings.view");
  else if (!canAny(user, ["settings.view", "products.manage"])) requirePermission(user, "settings.view");
  return prisma.taxRate.findMany({
    where: opts.includeInactive ? {} : { isActive: true },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    include: { _count: { select: { products: { where: { archivedAt: null } } } } },
  });
}
export type TaxRateRow = Awaited<ReturnType<typeof listTaxRates>>[number];

/**
 * Choices for the product form: active rates, plus the product's own rate if it was deactivated
 * (so editing a product doesn't silently change it). The default rate is labelled.
 */
export async function listTaxRateOptions(user: PermissionSubject, includeId?: string | null) {
  requirePermission(user, "products.view");
  const [rows, setting] = await Promise.all([
    prisma.taxRate.findMany({
      where: { OR: [{ isActive: true }, ...(includeId ? [{ id: includeId }] : [])] },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      select: { id: true, name: true, rate: true, isDefault: true, isActive: true },
    }),
    getSetting("tax"),
  ]);
  const label = (r: (typeof rows)[number]) => `${r.name} (${dec(r.rate).toString()}%)${r.isActive ? "" : " · inactive"}`;
  const fallback = rows.find((r) => r.isDefault);
  return {
    enabled: setting.enabled,
    defaultLabel: fallback ? `Default rate: ${label(fallback)}` : "Default rate (none set: 0%)",
    options: rows.map((r) => ({ value: r.id, label: label(r) })),
  };
}
export type TaxRateOptions = Awaited<ReturnType<typeof listTaxRateOptions>>;

async function assertNameFree(db: Db, name: string, selfId?: string) {
  const clash = await db.taxRate.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(selfId ? { id: { not: selfId } } : {}) } });
  if (clash) throw fieldConflict("name", `A tax rate called "${clash.name}" already exists.`);
}

export async function createTaxRate(ctx: ServiceContext, input: TaxRateInput) {
  requirePermission(ctx.user, "settings.manage");
  return prisma.$transaction(async (tx) => {
    await assertNameFree(tx, input.name);
    // One default at a time: choosing a new default clears the old one (a deferred trigger checks it).
    if (input.isDefault) await tx.taxRate.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    const created = await tx.taxRate.create({ data: input });
    await recordAudit(tx, ctx, {
      action: "tax_rate.created",
      entityType: "TaxRate",
      entityId: created.id,
      changes: { name: created.name, rate: created.rate.toString(), isDefault: created.isDefault },
    });
    return created;
  });
}

export async function updateTaxRate(ctx: ServiceContext, id: string, input: TaxRateInput) {
  requirePermission(ctx.user, "settings.manage");
  return prisma.$transaction(async (tx) => {
    const before = await tx.taxRate.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Tax rate");
    if (input.name !== before.name) await assertNameFree(tx, input.name, id);
    if (!input.isActive && input.isDefault) {
      throw new BusinessRuleError("DEFAULT_TAX_RATE_INACTIVE", "The default rate must stay active. Choose another default first.");
    }
    if (input.isDefault && !before.isDefault) {
      await tx.taxRate.updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } });
    }
    const updated = await tx.taxRate.update({ where: { id }, data: input });
    // Products that named a rate that is now inactive fall back to the default rate.
    const fallbackProducts = !updated.isActive && before.isActive ? await tx.product.count({ where: { taxRateId: id, archivedAt: null } }) : 0;
    await recordAudit(tx, ctx, {
      action: "tax_rate.updated",
      entityType: "TaxRate",
      entityId: id,
      changes: { ...diffChanges(before, updated), ...(fallbackProducts ? { productsNowOnDefault: fallbackProducts } : {}) },
    });
    return updated;
  });
}

/** How tax applies to new sales right now. */
export type TaxContext = {
  enabled: boolean;
  pricesIncludeTax: boolean;
  /** Rate (percent) for a product, given its own tax rate id (null = none). */
  rateFor: (taxRateId: string | null) => Decimal;
};

export async function getTaxContext(db: Db = prisma): Promise<TaxContext> {
  const setting = await getSetting("tax", db);
  if (!setting.enabled) return { enabled: false, pricesIncludeTax: setting.pricesIncludeTax, rateFor: () => dec(0) };
  const rates = await db.taxRate.findMany({ where: { isActive: true }, select: { id: true, rate: true, isDefault: true } });
  const byId = new Map(rates.map((r) => [r.id, dec(r.rate)]));
  const fallback = rates.find((r) => r.isDefault);
  const defaultRate = fallback ? dec(fallback.rate) : dec(0);
  return {
    enabled: true,
    pricesIncludeTax: setting.pricesIncludeTax,
    // An inactive or missing rate falls back to the default.
    rateFor: (taxRateId) => (taxRateId && byId.has(taxRateId) ? byId.get(taxRateId)! : defaultRate),
  };
}
