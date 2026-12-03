/**
 * Audit logging switch, read from AUDIT_LOG_ENABLED on every call (so tests can toggle it).
 *
 * Logging is ON unless the variable is exactly "false". A missing or misspelled value keeps it on,
 * so production cannot lose its audit trail by accident. Set it to "false" only in development
 * to save database space.
 *
 * No "server-only" import here, because prisma/seed.ts uses it too.
 */
export function isAuditLogEnabled(): boolean {
  return process.env.AUDIT_LOG_ENABLED?.trim().toLowerCase() !== "false";
}
