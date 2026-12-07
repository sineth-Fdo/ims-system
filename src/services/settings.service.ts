import "server-only";
import { prisma, type Db } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ServiceContext } from "@/lib/context";
import { requirePermission } from "@/lib/permissions";
import { zodToValidationError } from "@/lib/errors";
import {
  SETTINGS,
  SETTING_KEYS,
  type AllSettings,
  type SettingKey,
  type SettingValue,
} from "@/lib/settings/definitions";
import { diffChanges, recordAudit } from "./audit.service";

/**
 * Stored values are merged over defaults key-by-key, so adding a new field to a setting
 * never breaks older stored rows. Invalid stored data (e.g. edited by hand) falls back to defaults.
 */
function mergeWithDefaults<K extends SettingKey>(key: K, stored: unknown): SettingValue<K> {
  const def = SETTINGS[key];
  const candidate = { ...def.defaults, ...(stored && typeof stored === "object" ? stored : {}) };
  const parsed = def.schema.safeParse(candidate);
  return (parsed.success ? parsed.data : def.defaults) as SettingValue<K>;
}

/** All settings. No permission needed: shop name, currency, etc. appear throughout the UI. */
export async function getAllSettings(db: Db = prisma): Promise<AllSettings> {
  const rows = await db.systemSetting.findMany({ where: { key: { in: SETTING_KEYS } } });
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const result = {} as Record<SettingKey, unknown>;
  for (const key of SETTING_KEYS) result[key] = mergeWithDefaults(key, byKey.get(key));
  return result as AllSettings;
}

export async function getSetting<K extends SettingKey>(key: K, db: Db = prisma): Promise<SettingValue<K>> {
  const row = await db.systemSetting.findUnique({ where: { key: key as string } });
  return mergeWithDefaults(key, row?.value);
}

export async function updateSetting<K extends SettingKey>(
  ctx: ServiceContext,
  key: K,
  input: unknown,
): Promise<SettingValue<K>> {
  requirePermission(ctx.user, "settings.manage");
  const parsed = SETTINGS[key].schema.safeParse(input);
  if (!parsed.success) throw zodToValidationError(parsed.error);
  const value = parsed.data as SettingValue<K>;

  return prisma.$transaction(async (tx) => {
    const before = await getSetting(key, tx);
    await tx.systemSetting.upsert({
      where: { key },
      create: { key, value: value as Prisma.InputJsonValue, updatedById: ctx.user.id },
      update: { value: value as Prisma.InputJsonValue, updatedById: ctx.user.id },
    });
    await recordAudit(tx, ctx, {
      action: "settings.updated",
      entityType: "SystemSetting",
      entityId: key,
      changes: diffChanges(before, value),
    });
    return value;
  });
}
