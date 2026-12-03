import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { loadAuthUser, type AuthUser } from "@/lib/auth/session";
import type { ServiceContext } from "@/lib/context";
import type { AuthAdminGateway } from "@/lib/auth/auth-admin";

/** A unique suffix so tests never collide (the audit log is append-only, so we never delete rows). */
export const uniq = () => randomUUID().slice(0, 8);

export async function roleId(key: string) {
  return (await prisma.role.findUniqueOrThrow({ where: { key } })).id;
}

/** Insert a profile directly (bypassing Supabase) and return its id. */
export async function insertUser(roleKey: string, opts: { isActive?: boolean } = {}) {
  const id = randomUUID();
  await prisma.userProfile.create({
    data: { id, email: `${roleKey}-${uniq()}@test.local`, fullName: `${roleKey} ${uniq()}`, roleId: await roleId(roleKey), isActive: opts.isActive ?? true },
  });
  return id;
}

export async function contextFor(userId: string): Promise<ServiceContext> {
  const user = (await loadAuthUser(userId)) as AuthUser;
  if (!user) throw new Error("user not active");
  return { user, requestId: randomUUID(), ipAddress: "127.0.0.1", userAgent: "vitest" };
}

export async function newContext(roleKey: string) {
  return contextFor(await insertUser(roleKey));
}

/** Owner-count rules depend on global state: deactivate all owners so a test starts from a known state. */
export async function deactivateAllOwners() {
  await prisma.userProfile.updateMany({ where: { role: { key: "owner" } }, data: { isActive: false } });
}

/** In-memory stand-in for Supabase Auth admin calls; records what the service asked for. */
export class FakeAuthAdmin implements AuthAdminGateway {
  calls: { op: string; args: unknown[] }[] = [];
  nextId: string | null = null;
  failOn: string | null = null;

  private record(op: string, ...args: unknown[]) {
    this.calls.push({ op, args });
    if (this.failOn === op) throw new Error(`fake ${op} failure`);
  }
  async createUser(input: { email: string; password: string; fullName: string }) {
    this.record("createUser", input.email);
    const id = this.nextId ?? randomUUID();
    this.nextId = null;
    return { id };
  }
  async deleteUser(id: string) {
    this.record("deleteUser", id);
  }
  async setPassword(id: string) {
    this.record("setPassword", id);
  }
  async setBanned(id: string, banned: boolean) {
    this.record("setBanned", id, banned);
  }
  async updateEmail(id: string, email: string) {
    this.record("updateEmail", id, email);
  }
  ops() {
    return this.calls.map((c) => c.op);
  }
}
