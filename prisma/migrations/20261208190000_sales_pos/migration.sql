-- CreateEnum
CREATE TYPE "SaleStatus" AS ENUM ('COMPLETED', 'VOIDED');

-- CreateEnum
CREATE TYPE "ReturnCondition" AS ENUM ('SELLABLE', 'DAMAGED');

-- AlterTable
ALTER TABLE "product" ADD COLUMN     "tax_rate_id" UUID;

-- AlterTable
ALTER TABLE "stock_transaction" ADD COLUMN     "sale_item_id" UUID,
ADD COLUMN     "sales_return_item_id" UUID;

-- CreateTable
CREATE TABLE "tax_rate" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "rate" DECIMAL(5,2) NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tax_rate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "invoice_number" TEXT NOT NULL,
    "branch_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "customer_id" UUID,
    "walk_in_name" TEXT,
    "walk_in_phone" TEXT,
    "status" "SaleStatus" NOT NULL DEFAULT 'COMPLETED',
    "subtotal" DECIMAL(14,2) NOT NULL,
    "discount_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "grand_total" DECIMAL(14,2) NOT NULL,
    "prices_include_tax" BOOLEAN NOT NULL,
    "cost_total" DECIMAL(14,2) NOT NULL,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "returned_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "refunded_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "payment_status" "PaymentStatus" NOT NULL,
    "currency" TEXT NOT NULL,
    "notes" TEXT,
    "idempotency_key" UUID NOT NULL,
    "sold_by_id" UUID NOT NULL,
    "sold_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "sale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sale_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_name" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit_price" DECIMAL(14,2) NOT NULL,
    "gross_amount" DECIMAL(14,2) NOT NULL,
    "discount_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "bill_discount_share" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "tax_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "line_total" DECIMAL(14,2) NOT NULL,
    "unit_cost" DECIMAL(14,4) NOT NULL,
    "line_cost" DECIMAL(14,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sale_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_payment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sale_id" UUID NOT NULL,
    "payment_method_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "tendered_amount" DECIMAL(14,2),
    "change_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "reference" TEXT,
    "received_by_id" UUID NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_return" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "return_number" TEXT NOT NULL,
    "sale_id" UUID NOT NULL,
    "customer_id" UUID,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "total_amount" DECIMAL(14,2) NOT NULL,
    "tax_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "cost_amount" DECIMAL(14,2) NOT NULL,
    "credit_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "refund_amount" DECIMAL(14,2) NOT NULL,
    "refund_method_id" UUID,
    "refund_reference" TEXT,
    "idempotency_key" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_return_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_return_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "return_id" UUID NOT NULL,
    "sale_item_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "line_total" DECIMAL(14,2) NOT NULL,
    "tax_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(14,4) NOT NULL,
    "line_cost" DECIMAL(14,2) NOT NULL,
    "condition" "ReturnCondition" NOT NULL,
    "location_id" UUID NOT NULL,

    CONSTRAINT "sales_return_item_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_rate_name_key" ON "tax_rate"("name");

-- CreateIndex
CREATE UNIQUE INDEX "sale_invoice_number_key" ON "sale"("invoice_number");

-- CreateIndex
CREATE UNIQUE INDEX "sale_idempotency_key_key" ON "sale"("idempotency_key");

-- CreateIndex
CREATE INDEX "sale_sold_at_idx" ON "sale"("sold_at");

-- CreateIndex
CREATE INDEX "sale_customer_id_sold_at_idx" ON "sale"("customer_id", "sold_at");

-- CreateIndex
CREATE INDEX "sale_sold_by_id_sold_at_idx" ON "sale"("sold_by_id", "sold_at");

-- CreateIndex
CREATE INDEX "sale_status_sold_at_idx" ON "sale"("status", "sold_at");

-- CreateIndex
CREATE INDEX "sale_item_product_id_idx" ON "sale_item"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_item_sale_id_product_id_key" ON "sale_item"("sale_id", "product_id");

-- CreateIndex
CREATE INDEX "sale_payment_sale_id_idx" ON "sale_payment"("sale_id");

-- CreateIndex
CREATE INDEX "sale_payment_payment_method_id_received_at_idx" ON "sale_payment"("payment_method_id", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "sales_return_return_number_key" ON "sales_return"("return_number");

-- CreateIndex
CREATE UNIQUE INDEX "sales_return_idempotency_key_key" ON "sales_return"("idempotency_key");

-- CreateIndex
CREATE INDEX "sales_return_sale_id_idx" ON "sales_return"("sale_id");

-- CreateIndex
CREATE INDEX "sales_return_customer_id_created_at_idx" ON "sales_return"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "sales_return_created_at_idx" ON "sales_return"("created_at");

-- CreateIndex
CREATE INDEX "sales_return_item_sale_item_id_idx" ON "sales_return_item"("sale_item_id");

-- CreateIndex
CREATE INDEX "sales_return_item_product_id_idx" ON "sales_return_item"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_return_item_return_id_sale_item_id_key" ON "sales_return_item"("return_id", "sale_item_id");

-- CreateIndex
CREATE INDEX "product_tax_rate_id_idx" ON "product"("tax_rate_id");

-- CreateIndex
CREATE INDEX "stock_transaction_sale_item_id_idx" ON "stock_transaction"("sale_item_id");

-- CreateIndex
CREATE INDEX "stock_transaction_sales_return_item_id_idx" ON "stock_transaction"("sales_return_item_id");

-- CreateIndex
CREATE INDEX "stock_transaction_reversal_of_id_idx" ON "stock_transaction"("reversal_of_id");

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_tax_rate_id_fkey" FOREIGN KEY ("tax_rate_id") REFERENCES "tax_rate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_sale_item_id_fkey" FOREIGN KEY ("sale_item_id") REFERENCES "sale_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_sales_return_item_id_fkey" FOREIGN KEY ("sales_return_item_id") REFERENCES "sales_return_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale" ADD CONSTRAINT "sale_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale" ADD CONSTRAINT "sale_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale" ADD CONSTRAINT "sale_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale" ADD CONSTRAINT "sale_sold_by_id_fkey" FOREIGN KEY ("sold_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale" ADD CONSTRAINT "sale_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_method"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return" ADD CONSTRAINT "sales_return_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return" ADD CONSTRAINT "sales_return_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return" ADD CONSTRAINT "sales_return_refund_method_id_fkey" FOREIGN KEY ("refund_method_id") REFERENCES "payment_method"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return" ADD CONSTRAINT "sales_return_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_item" ADD CONSTRAINT "sales_return_item_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "sales_return"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_item" ADD CONSTRAINT "sales_return_item_sale_item_id_fkey" FOREIGN KEY ("sale_item_id") REFERENCES "sale_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_item" ADD CONSTRAINT "sales_return_item_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_item" ADD CONSTRAINT "sales_return_item_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Hand-written: integrity rules Prisma does not model (docs/DATABASE_DESIGN.md §4) ──────────

-- Stock ledger: every movement has exactly one source line, and sale movements point at the
-- matching document line. A SALE_VOID row also names the SALE row it reverses.
ALTER TABLE "stock_transaction" DROP CONSTRAINT "stock_transaction_one_source";
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_one_source" CHECK (
  num_nonnulls("stock_adjustment_item_id", "purchase_item_id", "purchase_return_item_id", "sale_item_id", "sales_return_item_id") = 1
);
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_sale_source_type" CHECK (
  ("sale_item_id" IS NOT NULL) = ("type" IN ('SALE', 'SALE_VOID'))
  AND ("sales_return_item_id" IS NOT NULL) = ("type" = 'SALE_RETURN')
  AND ("reversal_of_id" IS NOT NULL) = ("type" = 'SALE_VOID')
);

-- Tax rates ------------------------------------------------------------------------------------
ALTER TABLE "tax_rate" ADD CONSTRAINT "tax_rate_rate_range" CHECK ("rate" >= 0 AND "rate" <= 100);
ALTER TABLE "tax_rate" ADD CONSTRAINT "tax_rate_name_not_blank" CHECK (btrim("name") <> '');
-- The default rate must be usable.
ALTER TABLE "tax_rate" ADD CONSTRAINT "tax_rate_default_is_active" CHECK (NOT "is_default" OR "is_active");
-- At most one default (enforce_single_default() comes from the foundation migration; the trigger
-- was dropped with the first tax_rate table).
CREATE CONSTRAINT TRIGGER tax_rate_single_default AFTER INSERT OR UPDATE ON "tax_rate"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_single_default();

-- Sales ----------------------------------------------------------------------------------------
ALTER TABLE "sale" ADD CONSTRAINT "sale_amounts_non_negative" CHECK (
  "subtotal" >= 0 AND "discount_amount" >= 0 AND "discount_total" >= "discount_amount" AND "tax_total" >= 0
  AND "grand_total" >= 0 AND "cost_total" >= 0
  AND "paid_amount" >= 0 AND "returned_amount" >= 0 AND "refunded_amount" >= 0
);
ALTER TABLE "sale" ADD CONSTRAINT "sale_grand_total_formula" CHECK (
  "grand_total" = "subtotal" - "discount_total" + CASE WHEN "prices_include_tax" THEN 0 ELSE "tax_total" END
);
ALTER TABLE "sale" ADD CONSTRAINT "sale_returned_within_total" CHECK ("returned_amount" <= "grand_total");
ALTER TABLE "sale" ADD CONSTRAINT "sale_refunded_within_paid" CHECK ("refunded_amount" <= "paid_amount");
-- Never take more than is owed: what is still due can't go below zero.
ALTER TABLE "sale" ADD CONSTRAINT "sale_no_overpayment" CHECK (
  "grand_total" - "returned_amount" - "paid_amount" + "refunded_amount" >= 0
);
-- The payment status of a completed sale always agrees with the amounts (same rule as PUR-07).
ALTER TABLE "sale" ADD CONSTRAINT "sale_payment_status_derived" CHECK (
  "status" <> 'COMPLETED' OR "payment_status" = CASE
    WHEN "grand_total" - "returned_amount" - "paid_amount" + "refunded_amount" <= 0 THEN 'PAID'::"PaymentStatus"
    WHEN "paid_amount" - "refunded_amount" > 0 THEN 'PARTIALLY_PAID'::"PaymentStatus"
    ELSE 'UNPAID'::"PaymentStatus"
  END
);
-- SAL-07: walk-in customers can't take credit; walk-in details only on walk-in sales.
ALTER TABLE "sale" ADD CONSTRAINT "sale_walk_in_paid" CHECK ("customer_id" IS NOT NULL OR "payment_status" = 'PAID');
ALTER TABLE "sale" ADD CONSTRAINT "sale_walk_in_fields" CHECK (
  "customer_id" IS NULL OR ("walk_in_name" IS NULL AND "walk_in_phone" IS NULL)
);
ALTER TABLE "sale" ADD CONSTRAINT "sale_void_fields" CHECK (
  ("status" = 'VOIDED') = ("voided_at" IS NOT NULL)
  AND ("voided_at" IS NULL) = ("voided_by_id" IS NULL) AND ("voided_at" IS NULL) = ("void_reason" IS NULL)
  AND ("void_reason" IS NULL OR btrim("void_reason") <> '')
);
ALTER TABLE "sale" ADD CONSTRAINT "sale_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$');

-- A sale is a record: only the running payment / return totals may change, or it is voided once.
-- Voided is final. Sales are never deleted.
CREATE OR REPLACE FUNCTION sale_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  running constant text[] := ARRAY['paid_amount', 'returned_amount', 'refunded_amount', 'payment_status', 'updated_at'];
  void_fields constant text[] := ARRAY['status', 'voided_at', 'voided_by_id', 'void_reason', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Sales are never deleted: void the sale or take a return instead';
  END IF;
  IF OLD."status" = 'VOIDED' THEN
    RAISE EXCEPTION 'Sale % is voided and can''t be changed', OLD."invoice_number";
  END IF;
  IF NEW."status" = 'VOIDED' THEN
    IF (to_jsonb(NEW) - void_fields) IS DISTINCT FROM (to_jsonb(OLD) - void_fields) THEN
      RAISE EXCEPTION 'Voiding sale % may only set the void fields', OLD."invoice_number";
    END IF;
  ELSIF (to_jsonb(NEW) - running) IS DISTINCT FROM (to_jsonb(OLD) - running) THEN
    RAISE EXCEPTION 'Sale % can''t be changed', OLD."invoice_number"
      USING HINT = 'Correct it with a customer return.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sale_guard BEFORE UPDATE OR DELETE ON "sale"
  FOR EACH ROW EXECUTE FUNCTION sale_guard();

ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_amounts_non_negative" CHECK (
  "unit_price" >= 0 AND "gross_amount" >= 0 AND "discount_amount" >= 0 AND "bill_discount_share" >= 0
  AND "tax_rate" >= 0 AND "tax_rate" <= 100 AND "tax_amount" >= 0 AND "line_total" >= 0
  AND "unit_cost" >= 0 AND "line_cost" >= 0
);
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_gross_formula" CHECK ("gross_amount" = round("quantity" * "unit_price", 2));
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_discounts_within_gross" CHECK ("discount_amount" + "bill_discount_share" <= "gross_amount");
-- Tax is either inside the line total (prices include tax) or added on top of it.
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_line_total_formula" CHECK (
  "line_total" = "gross_amount" - "discount_amount" - "bill_discount_share"
  OR "line_total" = "gross_amount" - "discount_amount" - "bill_discount_share" + "tax_amount"
);
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_tax_within_total" CHECK ("tax_amount" <= "line_total");
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_line_cost_formula" CHECK ("line_cost" = round("quantity" * "unit_cost", 2));
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_snapshots_not_blank" CHECK (btrim("product_name") <> '' AND btrim("sku") <> '');

-- Cash may be handed over in excess (change); other methods pay exactly what they cover.
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_amounts" CHECK (
  "amount" > 0 AND "change_amount" >= 0
  AND (("tendered_amount" IS NULL AND "change_amount" = 0) OR "tendered_amount" = "amount" + "change_amount")
);

-- Customer returns -----------------------------------------------------------------------------
-- A return may be worth 0 (a free item brought back): the stock still comes back.
ALTER TABLE "sales_return" ADD CONSTRAINT "sales_return_amounts" CHECK (
  "total_amount" >= 0 AND "tax_amount" >= 0 AND "tax_amount" <= "total_amount" AND "cost_amount" >= 0
  AND "credit_amount" >= 0 AND "refund_amount" >= 0 AND "total_amount" = "credit_amount" + "refund_amount"
);
ALTER TABLE "sales_return" ADD CONSTRAINT "sales_return_refund_method" CHECK (
  ("refund_amount" > 0) = ("refund_method_id" IS NOT NULL)
  AND ("refund_reference" IS NULL OR "refund_amount" > 0)
);
ALTER TABLE "sales_return" ADD CONSTRAINT "sales_return_reason_not_blank" CHECK (btrim("reason") <> '');
ALTER TABLE "sales_return_item" ADD CONSTRAINT "sales_return_item_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "sales_return_item" ADD CONSTRAINT "sales_return_item_amounts_non_negative" CHECK (
  "line_total" >= 0 AND "tax_amount" >= 0 AND "tax_amount" <= "line_total" AND "unit_cost" >= 0 AND "line_cost" >= 0
);

-- History tables are append-only: corrections are new rows (voids, returns). TRUNCATE is blocked
-- too, on these and on the sale table.
CREATE TRIGGER sale_item_append_only BEFORE UPDATE OR DELETE ON "sale_item"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER sale_payment_append_only BEFORE UPDATE OR DELETE ON "sale_payment"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER sales_return_append_only BEFORE UPDATE OR DELETE ON "sales_return"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER sales_return_item_append_only BEFORE UPDATE OR DELETE ON "sales_return_item"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER sale_no_truncate BEFORE TRUNCATE ON "sale"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER sale_item_no_truncate BEFORE TRUNCATE ON "sale_item"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER sale_payment_no_truncate BEFORE TRUNCATE ON "sale_payment"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER sales_return_no_truncate BEFORE TRUNCATE ON "sales_return"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER sales_return_item_no_truncate BEFORE TRUNCATE ON "sales_return_item"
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
