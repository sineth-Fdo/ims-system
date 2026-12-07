-- CreateEnum
CREATE TYPE "FileCleanupReason" AS ENUM ('UNCONFIRMED_UPLOAD', 'DELETE_FAILED');

-- CreateEnum
CREATE TYPE "StockTransactionType" AS ENUM ('OPENING', 'PURCHASE_RECEIPT', 'SALE', 'SALE_RETURN', 'PURCHASE_RETURN', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'DAMAGE_OUT', 'DAMAGE_IN', 'WRITE_OFF', 'SALE_VOID', 'TRANSFER_OUT', 'TRANSFER_IN');

-- CreateEnum
CREATE TYPE "StockAdjustmentType" AS ENUM ('OPENING', 'COUNT_CORRECTION', 'DAMAGE', 'MISSING', 'FOUND', 'WRITE_OFF');

-- CreateTable
CREATE TABLE "pending_file_cleanup" (
    "path" TEXT NOT NULL,
    "reason" "FileCleanupReason" NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_file_cleanup_pkey" PRIMARY KEY ("path")
);

-- CreateTable
CREATE TABLE "inventory_level" (
    "product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "average_cost" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_level_pkey" PRIMARY KEY ("product_id","location_id")
);

-- CreateTable
CREATE TABLE "stock_transaction" (
    "id" BIGSERIAL NOT NULL,
    "product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "type" "StockTransactionType" NOT NULL,
    "quantity_change" DECIMAL(12,3) NOT NULL,
    "quantity_after" DECIMAL(12,3) NOT NULL,
    "unit_cost" DECIMAL(14,4) NOT NULL,
    "total_cost" DECIMAL(14,2) NOT NULL,
    "average_cost_after" DECIMAL(14,4) NOT NULL,
    "stock_adjustment_item_id" UUID,
    "reversal_of_id" BIGINT,
    "reason" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_adjustment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "adjustment_number" TEXT NOT NULL,
    "type" "StockAdjustmentType" NOT NULL,
    "location_id" UUID NOT NULL,
    "to_location_id" UUID,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "idempotency_key" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "posted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_adjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_adjustment_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "adjustment_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity_change" DECIMAL(12,3) NOT NULL,
    "quantity_before" DECIMAL(12,3) NOT NULL,
    "counted_quantity" DECIMAL(12,3),
    "unit_cost" DECIMAL(14,4) NOT NULL,
    "reason" TEXT,

    CONSTRAINT "stock_adjustment_item_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pending_file_cleanup_due_at_idx" ON "pending_file_cleanup"("due_at");

-- CreateIndex
CREATE INDEX "inventory_level_location_id_idx" ON "inventory_level"("location_id");

-- CreateIndex
CREATE INDEX "stock_transaction_product_id_id_idx" ON "stock_transaction"("product_id", "id");

-- CreateIndex
CREATE INDEX "stock_transaction_location_id_created_at_idx" ON "stock_transaction"("location_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_transaction_type_created_at_idx" ON "stock_transaction"("type", "created_at");

-- CreateIndex
CREATE INDEX "stock_transaction_created_at_idx" ON "stock_transaction"("created_at");

-- CreateIndex
CREATE INDEX "stock_transaction_stock_adjustment_item_id_idx" ON "stock_transaction"("stock_adjustment_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_adjustment_adjustment_number_key" ON "stock_adjustment"("adjustment_number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_adjustment_idempotency_key_key" ON "stock_adjustment"("idempotency_key");

-- CreateIndex
CREATE INDEX "stock_adjustment_posted_at_idx" ON "stock_adjustment"("posted_at");

-- CreateIndex
CREATE INDEX "stock_adjustment_type_posted_at_idx" ON "stock_adjustment"("type", "posted_at");

-- CreateIndex
CREATE INDEX "stock_adjustment_item_product_id_idx" ON "stock_adjustment_item"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_adjustment_item_adjustment_id_product_id_key" ON "stock_adjustment_item"("adjustment_id", "product_id");

-- AddForeignKey
ALTER TABLE "inventory_level" ADD CONSTRAINT "inventory_level_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_level" ADD CONSTRAINT "inventory_level_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_stock_adjustment_item_id_fkey" FOREIGN KEY ("stock_adjustment_item_id") REFERENCES "stock_adjustment_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "stock_transaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "stock_adjustment_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "stock_adjustment_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "inventory_location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "stock_adjustment_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_item" ADD CONSTRAINT "stock_adjustment_item_adjustment_id_fkey" FOREIGN KEY ("adjustment_id") REFERENCES "stock_adjustment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_item" ADD CONSTRAINT "stock_adjustment_item_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written: integrity rules Prisma does not model (docs/DATABASE_DESIGN.md §4) ──────────

-- Stock can never go negative, even if a service has a bug (STK-03). The inventory repository
-- relies on this constraint name to report "not enough stock".
ALTER TABLE "inventory_level" ADD CONSTRAINT "inventory_level_quantity_non_negative" CHECK ("quantity" >= 0);
ALTER TABLE "inventory_level" ADD CONSTRAINT "inventory_level_average_cost_non_negative" CHECK ("average_cost" >= 0);

ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_quantity_change_not_zero" CHECK ("quantity_change" <> 0);
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_quantity_after_non_negative" CHECK ("quantity_after" >= 0);
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_costs_non_negative" CHECK ("unit_cost" >= 0 AND "average_cost_after" >= 0);
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_total_cost_sign" CHECK (sign("total_cost") IN (sign("quantity_change"), 0));
-- Exactly one source document line per movement. Later phases add their line columns to this list.
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_one_source" CHECK (num_nonnulls("stock_adjustment_item_id") = 1);

ALTER TABLE "stock_adjustment" ADD CONSTRAINT "stock_adjustment_reason_not_blank" CHECK (btrim("reason") <> '');
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "stock_adjustment_to_location_rule" CHECK (
  ("type" = 'DAMAGE') = ("to_location_id" IS NOT NULL) AND ("to_location_id" IS NULL OR "to_location_id" <> "location_id")
);

ALTER TABLE "stock_adjustment_item" ADD CONSTRAINT "stock_adjustment_item_quantity_change_not_zero" CHECK ("quantity_change" <> 0);
ALTER TABLE "stock_adjustment_item" ADD CONSTRAINT "stock_adjustment_item_quantities_non_negative" CHECK (
  "quantity_before" >= 0 AND ("counted_quantity" IS NULL OR "counted_quantity" >= 0)
);
ALTER TABLE "stock_adjustment_item" ADD CONSTRAINT "stock_adjustment_item_unit_cost_non_negative" CHECK ("unit_cost" >= 0);

-- The ledger and posted adjustments are history: never updated or deleted (STK-04).
-- Corrections are new rows. forbid_update_delete() comes from the foundation migration.
CREATE TRIGGER stock_transaction_append_only BEFORE UPDATE OR DELETE ON "stock_transaction"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER stock_transaction_no_truncate BEFORE TRUNCATE ON "stock_transaction"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER stock_adjustment_append_only BEFORE UPDATE OR DELETE ON "stock_adjustment"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER stock_adjustment_no_truncate BEFORE TRUNCATE ON "stock_adjustment"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER stock_adjustment_item_append_only BEFORE UPDATE OR DELETE ON "stock_adjustment_item"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER stock_adjustment_item_no_truncate BEFORE TRUNCATE ON "stock_adjustment_item"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();

-- Supabase Data API lockdown for the new tables (same as the earlier migrations).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
  END IF;
END $$;
