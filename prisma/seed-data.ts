/**
 * Reference data every installation needs. Idempotent: safe to run on every deploy.
 * Shared by the CLI seed (prisma/seed.ts) and the integration test setup.
 *
 * Note: must not import modules marked "server-only" (this runs under plain Node via tsx).
 */
import type { PrismaClient } from "../src/generated/prisma/client";
import { PERMISSIONS, ALL_PERMISSION_KEYS } from "../src/lib/permissions/keys";
import { SYSTEM_ROLES, OWNER_ROLE_KEY, type SystemRoleKey } from "../src/lib/permissions/roles";
import { normalizeName } from "../src/lib/catalog/normalize";

export const STARTER_VEHICLE_MAKES = ["Toyota", "Nissan", "Honda", "Suzuki", "Mitsubishi", "Mazda", "Micro", "Bajaj", "TVS", "Hero", "Tata"];

export async function seedReferenceData(prisma: PrismaClient) {
  // 1. Permissions: mirror the code-defined list exactly.
  for (const key of ALL_PERMISSION_KEYS) {
    const { module, description } = PERMISSIONS[key];
    await prisma.permission.upsert({ where: { key }, create: { key, module, description }, update: { module, description } });
  }
  const removed = await prisma.permission.deleteMany({ where: { key: { notIn: ALL_PERMISSION_KEYS } } });
  const permissionIds = new Map((await prisma.permission.findMany()).map((p) => [p.key, p.id]));

  // 2. Built-in roles. Defaults apply only when a role is first created, so changes the owner
  //    makes later in Users → Roles survive re-seeding. The owner role always gets everything.
  for (const [key, def] of Object.entries(SYSTEM_ROLES) as [SystemRoleKey, (typeof SYSTEM_ROLES)[SystemRoleKey]][]) {
    const existing = await prisma.role.findUnique({ where: { key } });
    const role =
      existing ??
      (await prisma.role.create({
        data: { key, name: def.name, normalizedName: normalizeName(def.name), description: def.description, isSystem: true },
      }));
    if (!existing || key === OWNER_ROLE_KEY) {
      await prisma.rolePermission.createMany({
        data: def.permissions.map((p) => ({ roleId: role.id, permissionId: permissionIds.get(p)! })),
        skipDuplicates: true,
      });
    }
  }

  // 3. Default branch with a sellable shop-floor location and a quarantine for damaged stock.
  const branch = await prisma.branch.upsert({
    where: { code: "MAIN" },
    create: { code: "MAIN", name: "Main Shop", isDefault: true },
    update: {},
  });
  const locations = [
    { code: "MAIN", name: "Shop floor", type: "SELLABLE" as const, isDefault: true },
    { code: "DAMAGED", name: "Damaged stock", type: "DAMAGED" as const, isDefault: false },
  ];
  for (const loc of locations) {
    await prisma.inventoryLocation.upsert({
      where: { branchId_code: { branchId: branch.id, code: loc.code } },
      create: { ...loc, branchId: branch.id },
      update: {},
    });
  }

  // 4. Payment methods. CASH is a system method because the POS relies on it.
  const methods = [
    { code: "CASH", name: "Cash", kind: "CASH" as const, isSystem: true, sortOrder: 1 },
    { code: "CARD", name: "Card", kind: "CARD" as const, isSystem: false, sortOrder: 2 },
    { code: "BANK_TRANSFER", name: "Bank transfer", kind: "BANK_TRANSFER" as const, isSystem: false, sortOrder: 3 },
  ];
  for (const m of methods) {
    await prisma.paymentMethod.upsert({ where: { code: m.code }, create: m, update: {} });
  }

  // 5. Starter vehicle makes, only on a fresh install (no makes yet). After that the makes belong to
  //    the shop: makes it renamed, deactivated or deleted stay that way when the seed runs again.
  if ((await prisma.vehicleMake.count()) === 0) {
    await prisma.vehicleMake.createMany({
      data: STARTER_VEHICLE_MAKES.map((name) => ({ name, normalizedName: normalizeName(name) })),
      skipDuplicates: true,
    });
  }

  return { removedPermissions: removed.count };
}
