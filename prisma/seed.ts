/**
 * `npm run db:seed`: reference data plus the first owner account.
 *
 * The owner is created only if there is no active owner yet, from SEED_OWNER_EMAIL,
 * SEED_OWNER_PASSWORD and SEED_OWNER_NAME. After the first login, change the password
 * (Profile → Change password) and remove SEED_OWNER_PASSWORD from the environment.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { createClient } from "@supabase/supabase-js";
import { PrismaClient } from "../src/generated/prisma/client";
import { OWNER_ROLE_KEY } from "../src/lib/permissions/roles";
import { isAuditLogEnabled } from "../src/lib/audit-flag";
import { ensurePublicBucket } from "../src/lib/storage/bucket-setup";
import { PUBLIC_BUCKET } from "../src/lib/storage/constants";
import { seedReferenceData } from "./seed-data";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL! }) });

/** Secret-key Supabase client, or null when the Supabase settings are missing. */
function supabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return null;
  return createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function ensureOwner() {
  const ownerRole = await prisma.role.findUniqueOrThrow({ where: { key: OWNER_ROLE_KEY } });
  const activeOwners = await prisma.userProfile.count({ where: { roleId: ownerRole.id, isActive: true } });
  if (activeOwners > 0) {
    console.log("✓ An active owner already exists. Skipping owner creation.");
    return;
  }

  const email = process.env.SEED_OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_OWNER_PASSWORD;
  const fullName = process.env.SEED_OWNER_NAME?.trim() || "Shop Owner";
  const supabase = supabaseAdminClient();
  if (!email || !password || !supabase) {
    console.warn("! No owner exists. Set SEED_OWNER_EMAIL, SEED_OWNER_PASSWORD, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY, then re-run.");
    return;
  }

  // Reuse an existing auth account with this email (e.g. a re-run after a partial failure).
  let authUserId: string | undefined;
  for (let page = 1; !authUserId; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    authUserId = data.users.find((u) => u.email?.toLowerCase() === email)?.id;
    if (data.users.length < 200) break;
  }
  if (!authUserId) {
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    if (error) throw error;
    authUserId = data.user.id;
  }

  await prisma.userProfile.upsert({
    where: { id: authUserId },
    create: { id: authUserId, email, fullName, roleId: ownerRole.id, isActive: true },
    update: { roleId: ownerRole.id, isActive: true },
  });
  if (isAuditLogEnabled()) {
    await prisma.auditLog.create({
      data: { action: "user.created", entityType: "UserProfile", entityId: authUserId, changes: { email, role: OWNER_ROLE_KEY, source: "seed" } },
    });
  }
  console.log(`✓ Owner account ready: ${email}`);
}

async function main() {
  const result = await seedReferenceData(prisma);
  console.log(`✓ Reference data synced (removed ${result.removedPermissions} obsolete permissions)`);
  await ensureOwner();
  const admin = supabaseAdminClient();
  if (admin) {
    const bucket = await ensurePublicBucket(admin);
    console.log(`✓ Storage bucket "${PUBLIC_BUCKET}" ${bucket}`);
  } else {
    console.warn("! Supabase settings missing: storage bucket not set up.");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
