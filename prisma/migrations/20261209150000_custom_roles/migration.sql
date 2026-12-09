-- Custom roles: the shop can create its own roles. Role names must be unique ignoring case and
-- spacing, enforced by a stored normalized name (as for brands), backfilled for existing roles.

-- AlterTable
ALTER TABLE "role" ADD COLUMN "normalized_name" TEXT;
UPDATE "role" SET "normalized_name" = lower(regexp_replace(btrim("name"), '\s+', ' ', 'g'));
ALTER TABLE "role" ALTER COLUMN "normalized_name" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "role_normalized_name_key" ON "role"("normalized_name");

-- Names are never blank; custom role keys always carry the custom_ prefix, so they can never
-- take the key of a built-in role (owner, manager, cashier, stock_manager), now or later.
ALTER TABLE "role" ADD CONSTRAINT "role_name_not_blank" CHECK (btrim("name") <> '' AND btrim("normalized_name") <> '');
ALTER TABLE "role" ADD CONSTRAINT "role_custom_key_prefix" CHECK ("is_system" OR "key" LIKE 'custom\_%');
