import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/services/audit.service";

describe("database-level guarantees", () => {
  it("audit log is append-only: UPDATE, DELETE and TRUNCATE are rejected by the database", async () => {
    await recordAudit(prisma, null, { action: "test.event", entityType: "Test" });
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: "test.event" } });

    await expect(prisma.auditLog.update({ where: { id: row.id }, data: { action: "tampered" } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRawUnsafe("TRUNCATE audit_log")).rejects.toThrow(/append-only/);
    expect(await prisma.auditLog.count({ where: { id: row.id } })).toBe(1);
  });

  it("AUDIT_LOG_ENABLED=false writes nothing; any other value keeps logging on", async () => {
    try {
      process.env.AUDIT_LOG_ENABLED = "false";
      await recordAudit(prisma, null, { action: "test.disabled_event", entityType: "Test" });
      expect(await prisma.auditLog.count({ where: { action: "test.disabled_event" } })).toBe(0);

      process.env.AUDIT_LOG_ENABLED = "yes please";
      await recordAudit(prisma, null, { action: "test.enabled_event", entityType: "Test" });
      delete process.env.AUDIT_LOG_ENABLED;
      await recordAudit(prisma, null, { action: "test.enabled_event", entityType: "Test" });
      expect(await prisma.auditLog.count({ where: { action: "test.enabled_event" } })).toBe(2);
    } finally {
      process.env.AUDIT_LOG_ENABLED = "true";
    }
  });

  it("every table in the public schema has row level security enabled (Supabase Data API lockdown)", async () => {
    const rows = await prisma.$queryRaw<{ table: string; rls: boolean }[]>`
      SELECT c.relname AS table, c.relrowsecurity AS rls FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`;
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.filter((r) => !r.rls).map((r) => r.table)).toEqual([]);
  });

  it("anon and authenticated roles have no table privileges", async () => {
    const roles = await prisma.$queryRaw<{ rolname: string }[]>`SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')`;
    if (roles.length < 2) return; // plain Postgres (non-Supabase) has no such roles
    const grants = await prisma.$queryRaw<{ grantee: string; table_name: string }[]>`
      SELECT grantee, table_name FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')`;
    expect(grants).toEqual([]);
  });

  it("only one default branch can exist", async () => {
    await expect(prisma.branch.create({ data: { code: "B2", name: "Second", isDefault: true } })).rejects.toThrow(/default/i);
    const second = await prisma.branch.create({ data: { code: "B3", name: "Third", isDefault: false } });
    expect(second.isDefault).toBe(false);
  });

  it("seed created the default branch with a sellable and a damaged location", async () => {
    const branch = await prisma.branch.findFirstOrThrow({ where: { isDefault: true }, include: { locations: true } });
    expect(branch.locations.map((l) => [l.code, l.type]).sort()).toEqual([
      ["DAMAGED", "DAMAGED"],
      ["MAIN", "SELLABLE"],
    ]);
  });
});
