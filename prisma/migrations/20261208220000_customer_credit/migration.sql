-- CreateEnum
CREATE TYPE "CustomerPaymentStatus" AS ENUM ('POSTED', 'VOIDED');

-- CreateEnum
CREATE TYPE "CustomerLedgerType" AS ENUM ('OPENING_BALANCE', 'OPENING_BALANCE_VOID', 'SALE', 'SALE_PAYMENT', 'SALE_VOID', 'SALE_VOID_REFUND', 'PAYMENT', 'PAYMENT_VOID', 'RETURN', 'REFUND');

-- AlterTable
ALTER TABLE "sale" ADD COLUMN     "due_date" DATE;

-- CreateTable
CREATE TABLE "customer_opening_balance" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "as_of_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "customer_opening_balance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_payment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "receipt_number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "payment_method_id" UUID NOT NULL,
    "received_on" DATE NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "status" "CustomerPaymentStatus" NOT NULL DEFAULT 'POSTED',
    "idempotency_key" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "customer_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_payment_allocation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "payment_id" UUID NOT NULL,
    "sale_id" UUID,
    "opening_balance_id" UUID,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "customer_payment_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_ledger_entry" (
    "id" BIGSERIAL NOT NULL,
    "customer_id" UUID NOT NULL,
    "type" "CustomerLedgerType" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "sale_id" UUID,
    "customer_payment_id" UUID,
    "sales_return_id" UUID,
    "opening_balance_id" UUID,
    "description" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_ledger_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_opening_balance_customer_id_idx" ON "customer_opening_balance"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_payment_receipt_number_key" ON "customer_payment"("receipt_number");

-- CreateIndex
CREATE UNIQUE INDEX "customer_payment_idempotency_key_key" ON "customer_payment"("idempotency_key");

-- CreateIndex
CREATE INDEX "customer_payment_customer_id_created_at_idx" ON "customer_payment"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "customer_payment_created_at_idx" ON "customer_payment"("created_at");

-- CreateIndex
CREATE INDEX "customer_payment_allocation_payment_id_idx" ON "customer_payment_allocation"("payment_id");

-- CreateIndex
CREATE INDEX "customer_payment_allocation_sale_id_idx" ON "customer_payment_allocation"("sale_id");

-- CreateIndex
CREATE INDEX "customer_payment_allocation_opening_balance_id_idx" ON "customer_payment_allocation"("opening_balance_id");

-- CreateIndex
CREATE INDEX "customer_ledger_entry_customer_id_id_idx" ON "customer_ledger_entry"("customer_id", "id");

-- CreateIndex
CREATE INDEX "customer_ledger_entry_customer_id_created_at_idx" ON "customer_ledger_entry"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "customer_ledger_entry_sale_id_idx" ON "customer_ledger_entry"("sale_id");

-- CreateIndex
CREATE INDEX "customer_ledger_entry_customer_payment_id_idx" ON "customer_ledger_entry"("customer_payment_id");

-- CreateIndex
CREATE INDEX "customer_ledger_entry_sales_return_id_idx" ON "customer_ledger_entry"("sales_return_id");

-- CreateIndex
CREATE INDEX "customer_ledger_entry_opening_balance_id_idx" ON "customer_ledger_entry"("opening_balance_id");

-- CreateIndex
CREATE INDEX "customer_ledger_entry_created_at_idx" ON "customer_ledger_entry"("created_at");

-- CreateIndex
CREATE INDEX "sale_customer_id_payment_status_idx" ON "sale"("customer_id", "payment_status");

-- AddForeignKey
ALTER TABLE "customer_opening_balance" ADD CONSTRAINT "customer_opening_balance_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_opening_balance" ADD CONSTRAINT "customer_opening_balance_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_opening_balance" ADD CONSTRAINT "customer_opening_balance_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_method"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payment_allocation" ADD CONSTRAINT "customer_payment_allocation_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "customer_payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payment_allocation" ADD CONSTRAINT "customer_payment_allocation_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payment_allocation" ADD CONSTRAINT "customer_payment_allocation_opening_balance_id_fkey" FOREIGN KEY ("opening_balance_id") REFERENCES "customer_opening_balance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_ledger_entry" ADD CONSTRAINT "customer_ledger_entry_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_ledger_entry" ADD CONSTRAINT "customer_ledger_entry_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_ledger_entry" ADD CONSTRAINT "customer_ledger_entry_customer_payment_id_fkey" FOREIGN KEY ("customer_payment_id") REFERENCES "customer_payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_ledger_entry" ADD CONSTRAINT "customer_ledger_entry_sales_return_id_fkey" FOREIGN KEY ("sales_return_id") REFERENCES "sales_return"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_ledger_entry" ADD CONSTRAINT "customer_ledger_entry_opening_balance_id_fkey" FOREIGN KEY ("opening_balance_id") REFERENCES "customer_opening_balance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_ledger_entry" ADD CONSTRAINT "customer_ledger_entry_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═══════════════════════════════ Hand-written ═══════════════════════════════
-- Customer credit (docs/DATABASE_DESIGN.md §3.9, BUSINESS_RULES CRD-01..10).

-- Credit sales -----------------------------------------------------------------------------------
-- A due date only on a registered customer's sale, and every completed sale that still has
-- something to pay has one (so overdue and ageing never miss an invoice). due_date is not in
-- sale_guard()'s list of running fields: it is fixed when the sale is made.
ALTER TABLE "sale" ADD CONSTRAINT "sale_due_date_customer" CHECK ("due_date" IS NULL OR "customer_id" IS NOT NULL);
ALTER TABLE "sale" ADD CONSTRAINT "sale_unpaid_has_due_date" CHECK (
  "due_date" IS NOT NULL OR "status" <> 'COMPLETED' OR "payment_status" = 'PAID'
);
-- Refunds may now exceed what is still counted as paid: a customer paid on account, returned some
-- goods and got cash back, then the payment was voided (a bounced cheque). They owe the goods kept
-- plus the cash they received, which is exactly grand − returned − paid + refunded. The
-- "never take more than is owed" CHECK (sale_no_overpayment) still holds.
ALTER TABLE "sale" DROP CONSTRAINT "sale_refunded_within_paid";

-- Opening balances and payments ------------------------------------------------------------------
ALTER TABLE "customer_opening_balance" ADD CONSTRAINT "customer_opening_balance_amounts" CHECK (
  "amount" > 0 AND "paid_amount" >= 0 AND "paid_amount" <= "amount" AND "due_date" >= "as_of_date"
);
ALTER TABLE "customer_opening_balance" ADD CONSTRAINT "customer_opening_balance_void_fields" CHECK (
  ("voided_at" IS NULL) = ("voided_by_id" IS NULL) AND ("voided_at" IS NULL) = ("void_reason" IS NULL)
  AND ("voided_at" IS NULL OR "paid_amount" = 0)
  AND ("void_reason" IS NULL OR btrim("void_reason") <> '')
);

ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_void_fields" CHECK (
  ("status" = 'VOIDED') = ("voided_at" IS NOT NULL)
  AND ("voided_at" IS NULL) = ("voided_by_id" IS NULL) AND ("voided_at" IS NULL) = ("void_reason" IS NULL)
  AND ("void_reason" IS NULL OR btrim("void_reason") <> '')
);
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_reference_not_blank" CHECK ("reference" IS NULL OR btrim("reference") <> '');

ALTER TABLE "customer_payment_allocation" ADD CONSTRAINT "customer_payment_allocation_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "customer_payment_allocation" ADD CONSTRAINT "customer_payment_allocation_one_target" CHECK (
  num_nonnulls("sale_id", "opening_balance_id") = 1
);

-- Only the running paid amount and the void fields of an opening balance may change.
CREATE OR REPLACE FUNCTION customer_opening_balance_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  allowed constant text[] := ARRAY['paid_amount', 'voided_at', 'voided_by_id', 'void_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Opening balances are never deleted: void it instead';
  END IF;
  IF OLD."voided_at" IS NOT NULL THEN
    RAISE EXCEPTION 'A voided opening balance can''t be changed';
  END IF;
  IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN
    RAISE EXCEPTION 'An opening balance can''t be edited: void it and enter it again';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER customer_opening_balance_guard BEFORE UPDATE OR DELETE ON "customer_opening_balance"
  FOR EACH ROW EXECUTE FUNCTION customer_opening_balance_guard();

-- A posted payment can only be voided (once); it is never edited or deleted (CRD-07).
CREATE OR REPLACE FUNCTION customer_payment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  void_fields constant text[] := ARRAY['status', 'voided_at', 'voided_by_id', 'void_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Customer payments are never deleted: void the payment instead';
  END IF;
  IF OLD."status" <> 'POSTED' OR NEW."status" <> 'VOIDED'
     OR (to_jsonb(NEW) - void_fields) IS DISTINCT FROM (to_jsonb(OLD) - void_fields) THEN
    RAISE EXCEPTION 'Customer payment % can only be voided, not changed', OLD."receipt_number";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER customer_payment_guard BEFORE UPDATE OR DELETE ON "customer_payment"
  FOR EACH ROW EXECUTE FUNCTION customer_payment_guard();

-- Customer account -------------------------------------------------------------------------------
ALTER TABLE "customer_ledger_entry" ADD CONSTRAINT "customer_ledger_entry_sign" CHECK (
  ("type" IN ('OPENING_BALANCE', 'SALE', 'SALE_VOID_REFUND', 'PAYMENT_VOID', 'REFUND') AND "amount" > 0)
  OR ("type" IN ('OPENING_BALANCE_VOID', 'SALE_PAYMENT', 'SALE_VOID', 'PAYMENT', 'RETURN') AND "amount" < 0)
);
ALTER TABLE "customer_ledger_entry" ADD CONSTRAINT "customer_ledger_entry_one_source" CHECK (
  num_nonnulls("sale_id", "customer_payment_id", "sales_return_id", "opening_balance_id") = 1
  AND CASE
    WHEN "type" IN ('SALE', 'SALE_PAYMENT', 'SALE_VOID', 'SALE_VOID_REFUND') THEN "sale_id" IS NOT NULL
    WHEN "type" IN ('PAYMENT', 'PAYMENT_VOID') THEN "customer_payment_id" IS NOT NULL
    WHEN "type" IN ('RETURN', 'REFUND') THEN "sales_return_id" IS NOT NULL
    ELSE "opening_balance_id" IS NOT NULL
  END
);
ALTER TABLE "customer_ledger_entry" ADD CONSTRAINT "customer_ledger_entry_description_not_blank" CHECK (btrim("description") <> '');

-- History tables are append-only: corrections are new rows (voids, reversals). TRUNCATE is blocked too.
CREATE TRIGGER customer_ledger_entry_append_only BEFORE UPDATE OR DELETE ON "customer_ledger_entry"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER customer_payment_allocation_append_only BEFORE UPDATE OR DELETE ON "customer_payment_allocation"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER customer_ledger_entry_no_truncate BEFORE TRUNCATE ON "customer_ledger_entry"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER customer_payment_allocation_no_truncate BEFORE TRUNCATE ON "customer_payment_allocation"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER customer_payment_no_truncate BEFORE TRUNCATE ON "customer_payment"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER customer_opening_balance_no_truncate BEFORE TRUNCATE ON "customer_opening_balance"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();

-- Backfill: sales and returns made to registered customers before this migration (Phase 5, all
-- paid in full) get their account rows, so statements show the full history. Each sale nets to 0.
INSERT INTO "customer_ledger_entry" ("customer_id", "type", "amount", "sale_id", "sales_return_id", "description", "created_by_id", "created_at")
SELECT customer_id, type::"CustomerLedgerType", amount, sale_id, sales_return_id, description, created_by_id, created_at
  FROM (
    SELECT s.customer_id, 'SALE' AS type, s.grand_total AS amount, s.id AS sale_id, NULL::uuid AS sales_return_id,
           'Sale ' || s.invoice_number AS description, s.sold_by_id AS created_by_id, s.sold_at AS created_at, 1 AS step
      FROM "sale" s WHERE s.customer_id IS NOT NULL AND s.grand_total > 0
    UNION ALL
    SELECT s.customer_id, 'SALE_PAYMENT', -s.paid_amount, s.id, NULL, 'Paid at the till on ' || s.invoice_number, s.sold_by_id, s.sold_at, 2
      FROM "sale" s WHERE s.customer_id IS NOT NULL AND s.paid_amount > 0
    UNION ALL
    SELECT s.customer_id, 'SALE_VOID', -s.grand_total, s.id, NULL, 'Sale ' || s.invoice_number || ' voided: ' || s.void_reason, s.voided_by_id, s.voided_at, 3
      FROM "sale" s WHERE s.customer_id IS NOT NULL AND s.status = 'VOIDED' AND s.grand_total > 0
    UNION ALL
    SELECT s.customer_id, 'SALE_VOID_REFUND', s.paid_amount, s.id, NULL, 'Money given back for voided ' || s.invoice_number, s.voided_by_id, s.voided_at, 4
      FROM "sale" s WHERE s.customer_id IS NOT NULL AND s.status = 'VOIDED' AND s.paid_amount > 0
    UNION ALL
    SELECT r.customer_id, 'RETURN', -r.total_amount, NULL, r.id, 'Return ' || r.return_number || ' on ' || s.invoice_number, r.created_by_id, r.created_at, 5
      FROM "sales_return" r JOIN "sale" s ON s.id = r.sale_id WHERE r.customer_id IS NOT NULL AND r.total_amount > 0
    UNION ALL
    SELECT r.customer_id, 'REFUND', r.refund_amount, NULL, r.id, 'Refund for ' || r.return_number, r.created_by_id, r.created_at, 6
      FROM "sales_return" r WHERE r.customer_id IS NOT NULL AND r.refund_amount > 0
  ) history
 ORDER BY created_at, step;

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
