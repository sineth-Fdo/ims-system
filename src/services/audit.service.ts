import "server-only";
import { prisma, type Db } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { RequestMeta } from "@/lib/context";
import { requirePermission, type PermissionSubject } from "@/lib/permissions";
import { isAuditLogEnabled } from "@/lib/audit-flag";

/**
 * Audit trail. Rows are append-only (enforced by a DB trigger). Pass the transaction client
 * when auditing a change, so the audit row commits or rolls back together with the change.
 */
export type AuditEntry = {
  action: string; // dotted, e.g. "user.created"
  entityType: string; // e.g. "UserProfile"
  entityId?: string | null;
  changes?: Prisma.InputJsonValue;
};

type Actor = RequestMeta & { user?: { id: string } | null };

export async function recordAudit(db: Db, actor: Actor | null, entry: AuditEntry): Promise<void> {
  // Switched off with AUDIT_LOG_ENABLED=false (development only, see src/lib/audit-flag.ts).
  if (!isAuditLogEnabled()) return;
  await db.auditLog.create({
    data: {
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      changes: entry.changes,
      userId: actor?.user?.id ?? null,
      ipAddress: actor?.ipAddress ?? null,
      userAgent: actor?.userAgent ?? null,
      requestId: actor?.requestId ?? null,
    },
  });
}

/**
 * Field-level diff of two flat records, for "updated" audit entries.
 * Only changed keys are kept. Values are stringified so Decimals and Dates serialize consistently.
 */
export function diffChanges(
  before: object,
  after: object,
): Record<string, { from: AuditScalar; to: AuditScalar }> {
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const out: Record<string, { from: AuditScalar; to: AuditScalar }> = {};
  for (const key of Object.keys(a)) {
    if (key === "createdAt" || key === "updatedAt") continue;
    const from = toAuditScalar(b[key]);
    const to = toAuditScalar(a[key]);
    if (from !== to) out[key] = { from, to };
  }
  return out;
}

type AuditScalar = string | number | boolean | null;

function toAuditScalar(v: unknown): AuditScalar {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "bigint") return v.toString();
  return String(v); // Decimal and other objects
}

export type AuditLogQuery = { page: number; pageSize: number; entityType?: string; userId?: string };

export async function listAuditLogs(user: PermissionSubject, query: AuditLogQuery) {
  requirePermission(user, "audit.view");
  const where = {
    ...(query.entityType ? { entityType: query.entityType } : {}),
    ...(query.userId ? { userId: query.userId } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { id: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { user: { select: { fullName: true, email: true } } },
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { rows, total };
}
