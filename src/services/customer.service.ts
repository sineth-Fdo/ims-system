import "server-only";
import { prisma, type TxClient } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { dec } from "@/lib/money";
import type { ServiceContext } from "@/lib/context";
import { AppError, NotFoundError } from "@/lib/errors";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { normalizePhone, searchTokens } from "@/lib/catalog/normalize";
import type { CustomerInput, PartyListQuery } from "@/lib/validations/parties";
import { diffChanges, recordAudit } from "./audit.service";
import { nextCustomerCode } from "./code.service";

/**
 * Customers. Codes (CUS-0001) are generated. Customers are deactivated, never deleted.
 * There is no balance column: balances come from the customer ledger (Phase 6), which also
 * enforces the credit limit. Two customers may share a phone number (families, businesses),
 * but the user is warned first and has to confirm.
 */

export async function listCustomers(user: PermissionSubject, query: PartyListQuery) {
  requirePermission(user, "customers.view");
  const and: Prisma.CustomerWhereInput[] = searchTokens(query.q).map((t) => ({
    OR: [
      { name: { contains: t, mode: "insensitive" } },
      { code: { contains: t, mode: "insensitive" } },
      { phone: { contains: normalizePhone(t) ?? t } },
    ],
  }));
  if (query.status) and.push({ isActive: query.status === "active" });
  const where: Prisma.CustomerWhereInput = { AND: and };
  const [rows, total] = await Promise.all([
    prisma.customer.findMany({
      where,
      orderBy: [{ isActive: "desc" }, { name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.customer.count({ where }),
  ]);
  // What each customer owes (Σ of their account, CRD-01), for the list and the till's customer search.
  const balances = new Map(
    (
      await prisma.customerLedgerEntry.groupBy({ by: ["customerId"], where: { customerId: { in: rows.map((r) => r.id) } }, _sum: { amount: true } })
    ).map((b) => [b.customerId, dec(b._sum.amount ?? 0).toFixed(2)]),
  );
  return { rows: rows.map((r) => ({ ...r, balance: balances.get(r.id) ?? "0.00" })), total, page: query.page, pageSize: query.pageSize };
}

export async function getCustomer(user: PermissionSubject, id: string) {
  requirePermission(user, "customers.view");
  const customer = await prisma.customer.findUnique({ where: { id }, include: { createdBy: { select: { fullName: true } } } });
  if (!customer) throw new NotFoundError("Customer");
  return customer;
}

async function checkPhone(tx: TxClient, phone: string | null, confirmed: boolean, selfId?: string) {
  if (!phone || confirmed) return;
  const others = await tx.customer.findMany({
    where: { phone, ...(selfId ? { id: { not: selfId } } : {}) },
    select: { id: true, code: true, name: true },
    take: 5,
  });
  if (others.length) {
    throw new AppError(409, "PHONE_IN_USE", "Another customer already has this phone number.", { matches: others });
  }
}

function customerData(input: CustomerInput) {
  const { confirmDuplicatePhone, ...rest } = input;
  void confirmDuplicatePhone;
  return { ...rest, phone: normalizePhone(input.phone) };
}

export async function createCustomer(ctx: ServiceContext, input: CustomerInput) {
  requirePermission(ctx.user, "customers.manage");
  return prisma.$transaction(async (tx) => {
    const data = customerData(input);
    await checkPhone(tx, data.phone, input.confirmDuplicatePhone);
    const created = await tx.customer.create({ data: { ...data, code: await nextCustomerCode(tx), createdById: ctx.user.id } });
    await recordAudit(tx, ctx, {
      action: "customer.created",
      entityType: "Customer",
      entityId: created.id,
      changes: { code: created.code, name: created.name, creditLimit: created.creditLimit?.toString() ?? null },
    });
    return created;
  });
}

export async function updateCustomer(ctx: ServiceContext, id: string, input: CustomerInput) {
  requirePermission(ctx.user, "customers.manage");
  return prisma.$transaction(async (tx) => {
    const before = await tx.customer.findUnique({ where: { id } });
    if (!before) throw new NotFoundError("Customer");
    const data = customerData(input);
    if (data.phone !== before.phone) await checkPhone(tx, data.phone, input.confirmDuplicatePhone, id);
    const updated = await tx.customer.update({ where: { id }, data });
    await recordAudit(tx, ctx, { action: "customer.updated", entityType: "Customer", entityId: id, changes: diffChanges(before, updated) });
    return updated;
  });
}
