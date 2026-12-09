import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import type { RequestMeta } from "@/lib/context";
import { contextFor, insertUser } from "./helpers";

/**
 * Sign-in and password flows against the real database, with Supabase Auth replaced by a fake.
 * Phase 8 turned audit logging back on: these tests prove a login leaves an auth.login row
 * when AUDIT_LOG_ENABLED is unset, which is how production runs.
 */
const supabase = {
  signInWithPassword: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  updateUser: vi.fn(async () => ({ error: null })),
};
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: supabase }),
}));

const { login, changeOwnPassword } = await import("@/services/auth.service");

const meta = (): RequestMeta => ({ requestId: randomUUID(), ipAddress: `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, userAgent: "vitest" });

let savedFlag: string | undefined;
beforeEach(() => {
  savedFlag = process.env.AUDIT_LOG_ENABLED;
  delete process.env.AUDIT_LOG_ENABLED; // the production default: no variable at all
  supabase.signInWithPassword.mockReset();
  supabase.signOut.mockClear();
  supabase.updateUser.mockClear();
});
afterEach(() => {
  if (savedFlag === undefined) delete process.env.AUDIT_LOG_ENABLED;
  else process.env.AUDIT_LOG_ENABLED = savedFlag;
});

describe("login", () => {
  it("records auth.login with the request id and updates last login (audit on by default)", async () => {
    const userId = await insertUser("cashier");
    const profile = await prisma.userProfile.findUniqueOrThrow({ where: { id: userId } });
    supabase.signInWithPassword.mockResolvedValue({ data: { user: { id: userId } }, error: null });

    const m = meta();
    const user = await login(m, { email: profile.email, password: "secret123" });

    expect(user.id).toBe(userId);
    const row = await prisma.auditLog.findFirst({ where: { action: "auth.login", entityId: userId } });
    expect(row).toMatchObject({ userId, requestId: m.requestId, ipAddress: m.ipAddress, userAgent: "vitest" });
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { id: userId } })).lastLoginAt).not.toBeNull();
  });

  it("records failed attempts without saying whether the email exists", async () => {
    const email = `nobody-${randomUUID().slice(0, 8)}@test.local`;
    supabase.signInWithPassword.mockResolvedValue({ data: { user: null }, error: { code: "invalid_credentials" } });

    await expect(login(meta(), { email, password: "wrong-password" })).rejects.toMatchObject({ status: 401, message: "Invalid email or password." });
    const row = await prisma.auditLog.findFirst({ where: { action: "auth.login_failed" }, orderBy: { createdAt: "desc" } });
    expect(row?.changes).toMatchObject({ email, reason: "invalid_credentials" });
  });

  it("blocks a deactivated user and ends the Supabase session", async () => {
    const userId = await insertUser("cashier", { isActive: false });
    const profile = await prisma.userProfile.findUniqueOrThrow({ where: { id: userId } });
    supabase.signInWithPassword.mockResolvedValue({ data: { user: { id: userId } }, error: null });

    await expect(login(meta(), { email: profile.email, password: "secret123" })).rejects.toMatchObject({ status: 403 });
    expect(supabase.signOut).toHaveBeenCalled();
    expect(await prisma.auditLog.count({ where: { action: "auth.login_blocked", entityId: userId } })).toBe(1);
  });

  it("rate-limits repeated attempts on one email, before asking Supabase", async () => {
    const email = `target-${randomUUID().slice(0, 8)}@test.local`;
    supabase.signInWithPassword.mockResolvedValue({ data: { user: null }, error: { code: "invalid_credentials" } });

    for (let i = 0; i < 10; i++) await expect(login(meta(), { email, password: "guess" })).rejects.toMatchObject({ status: 401 });
    await expect(login(meta(), { email, password: "guess" })).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(supabase.signInWithPassword).toHaveBeenCalledTimes(10);
  });

  it("can still be switched off for development with AUDIT_LOG_ENABLED=false", async () => {
    process.env.AUDIT_LOG_ENABLED = "false";
    const userId = await insertUser("cashier");
    const profile = await prisma.userProfile.findUniqueOrThrow({ where: { id: userId } });
    supabase.signInWithPassword.mockResolvedValue({ data: { user: { id: userId } }, error: null });

    await login(meta(), { email: profile.email, password: "secret123" });
    expect(await prisma.auditLog.count({ where: { action: "auth.login", entityId: userId } })).toBe(0);
  });
});

describe("changing your own password", () => {
  it("is audited and limited to 5 attempts per 15 minutes", async () => {
    const ctx = await contextFor(await insertUser("cashier"));
    for (let i = 0; i < 5; i++) await changeOwnPassword(ctx, `new-password-${i}`);
    await expect(changeOwnPassword(ctx, "one-more-time")).rejects.toMatchObject({ status: 429 });
    expect(supabase.updateUser).toHaveBeenCalledTimes(5);
    expect(await prisma.auditLog.count({ where: { action: "auth.password_changed", entityId: ctx.user.id } })).toBe(5);
  });
});
