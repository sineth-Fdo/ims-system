-- Phase 2: master data (catalog, vehicle compatibility, suppliers, customers).

-- Trigram search (pg_trgm) speeds up "contains" searches (ILIKE '%…%') on names and part numbers.
-- Supabase keeps extensions in the "extensions" schema, which is on the postgres role's search_path.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
SET search_path TO "$user", public, extensions;

-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "PartNumberType" AS ENUM ('OEM', 'ALTERNATE', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "FuelType" AS ENUM ('PETROL', 'DIESEL', 'HYBRID', 'ELECTRIC', 'LPG', 'OTHER');

-- CreateEnum
CREATE TYPE "Transmission" AS ENUM ('MANUAL', 'AUTOMATIC', 'CVT', 'OTHER');

-- CreateEnum
CREATE TYPE "FitmentPosition" AS ENUM ('ANY', 'FRONT', 'REAR', 'LEFT', 'RIGHT', 'FRONT_LEFT', 'FRONT_RIGHT', 'REAR_LEFT', 'REAR_RIGHT');

-- CreateTable
CREATE TABLE "category" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brand" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "brand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sku" TEXT NOT NULL,
    "barcode" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category_id" UUID,
    "brand_id" UUID,
    "manufacturer_part_number" TEXT,
    "mpn_normalized" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'pcs',
    "allow_fractional_qty" BOOLEAN NOT NULL DEFAULT false,
    "selling_price" DECIMAL(14,2) NOT NULL,
    "purchase_price" DECIMAL(14,2),
    "reorder_level" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "status" "ProductStatus" NOT NULL DEFAULT 'ACTIVE',
    "archived_at" TIMESTAMPTZ(6),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_part_number" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "product_id" UUID NOT NULL,
    "part_number" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "type" "PartNumberType" NOT NULL,
    "source" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_part_number_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_image" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "product_id" UUID NOT NULL,
    "storage_path" TEXT NOT NULL,
    "thumb_path" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "alt_text" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_image_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_make" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicle_make_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_model" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "make_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicle_model_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_engine" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "capacity_cc" INTEGER,
    "fuel_type" "FuelType",
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicle_engine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "model_id" UUID NOT NULL,
    "generation" TEXT,
    "chassis_code" TEXT,
    "year_from" INTEGER NOT NULL,
    "year_to" INTEGER,
    "engine_id" UUID,
    "fuel_type" "FuelType",
    "transmission" "Transmission",
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_compatibility" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "product_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "position" "FitmentPosition" NOT NULL DEFAULT 'ANY',
    "notes" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_compatibility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact_person" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "payment_terms_days" INTEGER,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "credit_limit" DECIMAL(14,2),
    "credit_days" INTEGER,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "category_slug_key" ON "category"("slug");

-- CreateIndex
CREATE INDEX "category_parent_id_idx" ON "category"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "brand_normalized_name_key" ON "brand"("normalized_name");

-- CreateIndex
CREATE UNIQUE INDEX "product_sku_key" ON "product"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "product_barcode_key" ON "product"("barcode");

-- CreateIndex
CREATE INDEX "product_category_id_idx" ON "product"("category_id");

-- CreateIndex
CREATE INDEX "product_status_archived_at_idx" ON "product"("status", "archived_at");

-- CreateIndex
CREATE INDEX "product_name_trgm_idx" ON "product" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "product_sku_trgm_idx" ON "product" USING GIN ("sku" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "product_mpn_trgm_idx" ON "product" USING GIN ("mpn_normalized" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "product_brand_id_mpn_normalized_key" ON "product"("brand_id", "mpn_normalized");

-- CreateIndex
CREATE INDEX "product_part_number_trgm_idx" ON "product_part_number" USING GIN ("normalized" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "product_part_number_product_id_normalized_key" ON "product_part_number"("product_id", "normalized");

-- CreateIndex
CREATE UNIQUE INDEX "product_image_storage_path_key" ON "product_image"("storage_path");

-- CreateIndex
CREATE UNIQUE INDEX "product_image_thumb_path_key" ON "product_image"("thumb_path");

-- CreateIndex
CREATE INDEX "product_image_product_id_sort_order_idx" ON "product_image"("product_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_make_normalized_name_key" ON "vehicle_make"("normalized_name");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_model_make_id_normalized_name_key" ON "vehicle_model"("make_id", "normalized_name");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_engine_code_key" ON "vehicle_engine"("code");

-- CreateIndex
CREATE INDEX "vehicle_model_id_year_from_year_to_idx" ON "vehicle"("model_id", "year_from", "year_to");

-- CreateIndex
CREATE INDEX "vehicle_engine_id_idx" ON "vehicle"("engine_id");

-- CreateIndex
CREATE INDEX "vehicle_compatibility_vehicle_id_idx" ON "vehicle_compatibility"("vehicle_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_compatibility_product_id_vehicle_id_position_key" ON "vehicle_compatibility"("product_id", "vehicle_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_code_key" ON "supplier"("code");

-- CreateIndex
CREATE INDEX "supplier_name_trgm_idx" ON "supplier" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "customer_code_key" ON "customer"("code");

-- CreateIndex
CREATE INDEX "customer_phone_idx" ON "customer"("phone");

-- CreateIndex
CREATE INDEX "customer_name_trgm_idx" ON "customer" USING GIN ("name" gin_trgm_ops);

-- AddForeignKey
ALTER TABLE "category" ADD CONSTRAINT "category_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_part_number" ADD CONSTRAINT "product_part_number_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_image" ADD CONSTRAINT "product_image_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_image" ADD CONSTRAINT "product_image_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_model" ADD CONSTRAINT "vehicle_model_make_id_fkey" FOREIGN KEY ("make_id") REFERENCES "vehicle_make"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "vehicle_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_engine_id_fkey" FOREIGN KEY ("engine_id") REFERENCES "vehicle_engine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_compatibility" ADD CONSTRAINT "vehicle_compatibility_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_compatibility" ADD CONSTRAINT "vehicle_compatibility_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_compatibility" ADD CONSTRAINT "vehicle_compatibility_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer" ADD CONSTRAINT "customer_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ════════════════════════════════════════════════════════════════════════════
-- Hand-written section: database-level guarantees Prisma does not model.
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE "category" ADD CONSTRAINT "category_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "category" ADD CONSTRAINT "category_name_not_blank" CHECK (btrim("name") <> '');
ALTER TABLE "brand" ADD CONSTRAINT "brand_name_not_blank" CHECK (btrim("name") <> '');

ALTER TABLE "product" ADD CONSTRAINT "product_sku_format" CHECK ("sku" = upper("sku") AND btrim("sku") <> '');
ALTER TABLE "product" ADD CONSTRAINT "product_name_not_blank" CHECK (btrim("name") <> '');
ALTER TABLE "product" ADD CONSTRAINT "product_selling_price_non_negative" CHECK ("selling_price" >= 0);
ALTER TABLE "product" ADD CONSTRAINT "product_purchase_price_non_negative" CHECK ("purchase_price" IS NULL OR "purchase_price" >= 0);
ALTER TABLE "product" ADD CONSTRAINT "product_reorder_level_non_negative" CHECK ("reorder_level" >= 0);
ALTER TABLE "product" ADD CONSTRAINT "product_mpn_pair" CHECK (("manufacturer_part_number" IS NULL) = ("mpn_normalized" IS NULL));

ALTER TABLE "product_part_number" ADD CONSTRAINT "product_part_number_not_blank" CHECK (btrim("normalized") <> '');
ALTER TABLE "product_image" ADD CONSTRAINT "product_image_size_positive" CHECK ("size_bytes" > 0);
ALTER TABLE "product_image" ADD CONSTRAINT "product_image_sort_order_non_negative" CHECK ("sort_order" >= 0);

ALTER TABLE "vehicle_engine" ADD CONSTRAINT "vehicle_engine_code_format" CHECK ("code" = upper("code") AND btrim("code") <> '');
ALTER TABLE "vehicle_engine" ADD CONSTRAINT "vehicle_engine_capacity_positive" CHECK ("capacity_cc" IS NULL OR "capacity_cc" > 0);
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_year_range" CHECK (
  "year_from" BETWEEN 1900 AND 2100 AND ("year_to" IS NULL OR ("year_to" BETWEEN "year_from" AND 2100))
);

ALTER TABLE "supplier" ADD CONSTRAINT "supplier_payment_terms_non_negative" CHECK ("payment_terms_days" IS NULL OR "payment_terms_days" >= 0);
ALTER TABLE "customer" ADD CONSTRAINT "customer_credit_limit_non_negative" CHECK ("credit_limit" IS NULL OR "credit_limit" >= 0);
ALTER TABLE "customer" ADD CONSTRAINT "customer_credit_days_non_negative" CHECK ("credit_days" IS NULL OR "credit_days" >= 0);

-- Supabase Data API lockdown for the new tables (same as the foundation migration).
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
