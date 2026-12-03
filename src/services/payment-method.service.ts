import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { BusinessRuleError, ConflictError, NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import type { PaymentMethodInput } from "@/lib/validations/payment-methods";
import { diffChanges, recordAudit } from "./audit.service";

export async function listPaymentMethods(user: PermissionSubject, opts: { includeInactive?: boolean } = {}) {
  // Active methods are needed by the POS and payment screens. Inactive ones only by settings.
  if (opts.includeInactive) requirePermission(user, "settings.view");
  return prisma.paymentMethod.findMany({
    where: opts.includeInactive ? {} : { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
}

export async function createPaymentMethod(ctx: ServiceContext, input: PaymentMethodInput) {
  requirePermission(ctx.user, "settings.manage");
  const existing = await prisma.paymentMethod.findUnique({ where: { code: input.code } });
  if (existing) throw new ConflictError(`A payment method with code ${input.code} already exists.`);

  return prisma.$transaction(async (tx) => {
    const created = await tx.paymentMethod.create({ data: { ...input, isSystem: false } });
    await recordAudit(tx, ctx, {
      action: "payment_method.created",
      entityType: "PaymentMethod",
      entityId: created.id,
      changes: input as Prisma.InputJsonValue,
    });
    return created;
  });
}

export async function updatePaymentMethod(ctx: ServiceContext, id: string, input: PaymentMethodInput) {
  requirePermission(ctx.user, "settings.manage");
  return prisma.$transaction(async (tx) => {
    const before = await tx.paymentMethod.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Payment method");
    if (before.isSystem) {
      if (!input.isActive) throw new BusinessRuleError("SYSTEM_PAYMENT_METHOD", "Built-in payment methods cannot be deactivated.");
      if (input.code !== before.code || input.kind !== before.kind) {
        throw new BusinessRuleError("SYSTEM_PAYMENT_METHOD", "The code and type of built-in payment methods cannot be changed.");
      }
    }
    if (input.code !== before.code) {
      const clash = await tx.paymentMethod.findUnique({ where: { code: input.code } });
      if (clash) throw new ConflictError(`A payment method with code ${input.code} already exists.`);
    }
    const updated = await tx.paymentMethod.update({ where: { id }, data: input });
    await recordAudit(tx, ctx, {
      action: "payment_method.updated",
      entityType: "PaymentMethod",
      entityId: id,
      changes: diffChanges(before, updated),
    });
    return updated;
  });
}
