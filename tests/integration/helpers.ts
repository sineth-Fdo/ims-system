import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { loadAuthUser, type AuthUser } from "@/lib/auth/session";
import type { ServiceContext } from "@/lib/context";
import type { AuthAdminGateway } from "@/lib/auth/auth-admin";
import type { StorageGateway } from "@/lib/storage/storage-gateway";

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

/** First bytes of real files, for the content check (magic numbers). */
export const FILE_SIGNATURES = {
  "image/webp": Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]),
  "image/jpeg": Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
  html: new TextEncoder().encode("<html><script>alert(1)</script>"),
};

/** In-memory stand-in for Supabase Storage. `put` simulates the browser's upload to a signed URL. */
export class FakeStorage implements StorageGateway {
  files = new Map<string, { size: number; contentType: string | null; bytes: Uint8Array }>();
  issued: string[] = [];
  removed: string[] = [];
  failRemove = false;

  async createUploadUrl(path: string) {
    this.issued.push(path);
    return { signedUrl: `https://storage.test/upload/${path}?token=t` };
  }
  async info(path: string) {
    const file = this.files.get(path);
    return file ? { size: file.size, contentType: file.contentType } : null;
  }
  async readStart(path: string, length: number) {
    return (this.files.get(path)?.bytes ?? new Uint8Array()).subarray(0, length);
  }
  async remove(paths: string[]) {
    if (this.failRemove) throw new Error("fake storage outage");
    for (const p of paths) {
      this.removed.push(p);
      this.files.delete(p);
    }
  }
  /** Store a file. By default its bytes match its declared type; pass `bytes` to lie about the content. */
  put(path: string, size = 50_000, contentType: string | null = "image/webp", bytes?: Uint8Array) {
    const signature = bytes ?? FILE_SIGNATURES[contentType as keyof typeof FILE_SIGNATURES] ?? FILE_SIGNATURES.html;
    this.files.set(path, { size, contentType, bytes: signature });
  }
}
