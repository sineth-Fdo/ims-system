import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { loadAuthUser } from "@/lib/auth/session";
import { ForbiddenError, ValidationError } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { setRolePermissions } from "@/services/role.service";
import { getAllSettings, updateSetting } from "@/services/settings.service";
import { createPaymentMethod, updatePaymentMethod } from "@/services/payment-method.service";
import { seedReferenceData } from "../../prisma/seed-data";
import { insertUser, newContext, roleId, uniq } from "./helpers";

describe("role permissions", () => {
  it("owner role is fixed; users cannot edit their own role; unknown keys are rejected", async () => {
    const owner = await newContext("owner");
    await expect(setRolePermissions(owner, await roleId("owner"), [])).rejects.toMatchObject({ code: "OWNER_ROLE_FIXED" });
    await expect(setRolePermissions(owner, await roleId("cashier"), ["made.up"])).rejects.toMatchObject({ code: "UNKNOWN_PERMISSION" });

    const cashier = await newContext("cashier");
    await expect(setRolePermissions(cashier, await roleId("manager"), [])).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("changes take effect on the user's next request and are audited", async () => {
    const owner = await newContext("owner");
    const cashierRole = await roleId("cashier");
    const cashierId = await insertUser("cashier");
    const before = (await loadAuthUser(cashierId))!;
    expect(before.permissions.has("reports.operational")).toBe(false);

    const result = await setRolePermissions(owner, cashierRole, [...before.permissions, "reports.operational"]);
    expect(result).toEqual({ added: ["reports.operational"], removed: [] });
    expect((await loadAuthUser(cashierId))!.permissions.has("reports.operational")).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "role.permissions_changed", entityId: cashierRole } })).toBeGreaterThan(0);

    // Re-seeding must not undo the owner's customization.
    await seedReferenceData(prisma as unknown as Parameters<typeof seedReferenceData>[0]);
    expect((await loadAuthUser(cashierId))!.permissions.has("reports.operational")).toBe(true);

    await setRolePermissions(owner, cashierRole, [...before.permissions]);
  });
});

describe("settings", () => {
  it("returns defaults when nothing is stored, validates writes, and audits the diff", async () => {
    const owner = await newContext("owner");
    expect((await getAllSettings()).sales.maxDiscountPercent).toBe(10);

    await expect(updateSetting(owner, "sales", { maxDiscountPercent: 150, defaultCreditDays: 30 })).rejects.toBeInstanceOf(ValidationError);

    const saved = await updateSetting(owner, "sales", { maxDiscountPercent: 15, defaultCreditDays: 30 });
    expect(saved.maxDiscountPercent).toBe(15);
    expect((await getAllSettings()).sales.maxDiscountPercent).toBe(15);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "settings.updated", entityId: "sales" }, orderBy: { id: "desc" } });
    expect(audit.changes).toEqual({ maxDiscountPercent: { from: 10, to: 15 } });
  });

  it("only users with settings.manage can change settings", async () => {
    const manager = await newContext("manager");
    await expect(updateSetting(manager, "shop.profile", { name: "Hacked" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("payment methods", () => {
  it("built-in CASH cannot be deactivated; codes are unique", async () => {
    const owner = await newContext("owner");
    const cash = await prisma.paymentMethod.findUniqueOrThrow({ where: { code: "CASH" } });
    await expect(
      updatePaymentMethod(owner, cash.id, { code: "CASH", name: "Cash", kind: "CASH", sortOrder: 1, isActive: false }),
    ).rejects.toMatchObject({ code: "SYSTEM_PAYMENT_METHOD" });

    const code = `M${uniq().toUpperCase().replace(/[^A-Z0-9]/g, "")}`.slice(0, 20);
    await createPaymentMethod(owner, { code, name: "Mobile wallet", kind: "OTHER", sortOrder: 5, isActive: true });
    await expect(createPaymentMethod(owner, { code, name: "Dup", kind: "OTHER", sortOrder: 5, isActive: true })).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe("rate limiting", () => {
  it("allows the limit within a window, then rejects with retry-after; a new window resets", async () => {
    const key = `test:${uniq()}`;
    const rule = { limit: 3, windowSeconds: 60 };
    const t0 = new Date("2026-01-01T00:00:10Z");
    for (let i = 0; i < 3; i++) await consumeRateLimit(key, rule, t0);
    await expect(consumeRateLimit(key, rule, t0)).rejects.toMatchObject({ code: "RATE_LIMITED", details: { retryAfterSeconds: 50 } });
    await expect(consumeRateLimit(key, rule, new Date("2026-01-01T00:01:05Z"))).resolves.toBeUndefined();
  });
});
