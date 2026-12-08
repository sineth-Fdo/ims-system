-- CreateEnum
CREATE TYPE "PurchaseStatus" AS ENUM ('DRAFT', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('UNPAID', 'PARTIALLY_PAID', 'PAID');

-- CreateEnum
CREATE TYPE "SupplierPaymentStatus" AS ENUM ('POSTED', 'VOIDED');

-- CreateEnum
CREATE TYPE "SupplierLedgerType" AS ENUM ('OPENING_BALANCE', 'OPENING_BALANCE_VOID', 'PURCHASE', 'PAYMENT', 'PAYMENT_VOID', 'RETURN', 'REFUND');

-- AlterTable
ALTER TABLE "stock_transaction" ADD COLUMN     "purchase_item_id" UUID,
ADD COLUMN     "purchase_return_item_id" UUID;

-- CreateTable
CREATE TABLE "purchase" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "purchase_number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "supplier_invoice_number" TEXT,
    "supplier_invoice_date" DATE,
    "due_date" DATE,
    "status" "PurchaseStatus" NOT NULL DEFAULT 'DRAFT',
    "subtotal" DECIMAL(14,2) NOT NULL,
    "discount_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "charges_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "tax_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "grand_total" DECIMAL(14,2) NOT NULL,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "returned_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "refunded_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "payment_status" "PaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "notes" TEXT,
    "idempotency_key" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6),
    "received_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "purchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "purchase_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit_cost" DECIMAL(14,4) NOT NULL,
    "discount_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "line_total" DECIMAL(14,2) NOT NULL,
    "landed_total" DECIMAL(14,2) NOT NULL,
    "landed_unit_cost" DECIMAL(14,4) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "purchase_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_charge" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "purchase_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "purchase_charge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_opening_balance" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "supplier_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "as_of_date" DATE NOT NULL,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "supplier_opening_balance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_payment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "payment_number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "payment_method_id" UUID NOT NULL,
    "paid_on" DATE NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "status" "SupplierPaymentStatus" NOT NULL DEFAULT 'POSTED',
    "idempotency_key" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "supplier_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_payment_allocation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "payment_id" UUID NOT NULL,
    "purchase_id" UUID,
    "opening_balance_id" UUID,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "supplier_payment_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_return" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "return_number" TEXT NOT NULL,
    "purchase_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "total_amount" DECIMAL(14,2) NOT NULL,
    "credit_amount" DECIMAL(14,2) NOT NULL,
    "refund_amount" DECIMAL(14,2) NOT NULL,
    "refund_method_id" UUID,
    "refund_reference" TEXT,
    "idempotency_key" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_return_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_return_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "return_id" UUID NOT NULL,
    "purchase_item_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit_cost" DECIMAL(14,4) NOT NULL,
    "line_total" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "purchase_return_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_ledger_entry" (
    "id" BIGSERIAL NOT NULL,
    "supplier_id" UUID NOT NULL,
    "type" "SupplierLedgerType" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "purchase_id" UUID,
    "supplier_payment_id" UUID,
    "purchase_return_id" UUID,
    "opening_balance_id" UUID,
    "description" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_ledger_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_purchase_number_key" ON "purchase"("purchase_number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_idempotency_key_key" ON "purchase"("idempotency_key");

-- CreateIndex
CREATE INDEX "purchase_supplier_id_created_at_idx" ON "purchase"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_status_received_at_idx" ON "purchase"("status", "received_at");

-- CreateIndex
CREATE INDEX "purchase_supplier_id_status_payment_status_idx" ON "purchase"("supplier_id", "status", "payment_status");

-- CreateIndex
CREATE INDEX "purchase_created_at_idx" ON "purchase"("created_at");

-- CreateIndex
CREATE INDEX "purchase_item_product_id_idx" ON "purchase_item"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_item_purchase_id_product_id_key" ON "purchase_item"("purchase_id", "product_id");

-- CreateIndex
CREATE INDEX "purchase_charge_purchase_id_idx" ON "purchase_charge"("purchase_id");

-- CreateIndex
CREATE INDEX "supplier_opening_balance_supplier_id_idx" ON "supplier_opening_balance"("supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payment_payment_number_key" ON "supplier_payment"("payment_number");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payment_idempotency_key_key" ON "supplier_payment"("idempotency_key");

-- CreateIndex
CREATE INDEX "supplier_payment_supplier_id_created_at_idx" ON "supplier_payment"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "supplier_payment_created_at_idx" ON "supplier_payment"("created_at");

-- CreateIndex
CREATE INDEX "supplier_payment_allocation_payment_id_idx" ON "supplier_payment_allocation"("payment_id");

-- CreateIndex
CREATE INDEX "supplier_payment_allocation_purchase_id_idx" ON "supplier_payment_allocation"("purchase_id");

-- CreateIndex
CREATE INDEX "supplier_payment_allocation_opening_balance_id_idx" ON "supplier_payment_allocation"("opening_balance_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_return_return_number_key" ON "purchase_return"("return_number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_return_idempotency_key_key" ON "purchase_return"("idempotency_key");

-- CreateIndex
CREATE INDEX "purchase_return_purchase_id_idx" ON "purchase_return"("purchase_id");

-- CreateIndex
CREATE INDEX "purchase_return_supplier_id_created_at_idx" ON "purchase_return"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_return_created_at_idx" ON "purchase_return"("created_at");

-- CreateIndex
CREATE INDEX "purchase_return_item_purchase_item_id_idx" ON "purchase_return_item"("purchase_item_id");

-- CreateIndex
CREATE INDEX "purchase_return_item_product_id_idx" ON "purchase_return_item"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_return_item_return_id_purchase_item_id_key" ON "purchase_return_item"("return_id", "purchase_item_id");

-- CreateIndex
CREATE INDEX "supplier_ledger_entry_supplier_id_id_idx" ON "supplier_ledger_entry"("supplier_id", "id");

-- CreateIndex
CREATE INDEX "supplier_ledger_entry_purchase_id_idx" ON "supplier_ledger_entry"("purchase_id");

-- CreateIndex
CREATE INDEX "supplier_ledger_entry_supplier_payment_id_idx" ON "supplier_ledger_entry"("supplier_payment_id");

-- CreateIndex
CREATE INDEX "supplier_ledger_entry_purchase_return_id_idx" ON "supplier_ledger_entry"("purchase_return_id");

-- CreateIndex
CREATE INDEX "supplier_ledger_entry_opening_balance_id_idx" ON "supplier_ledger_entry"("opening_balance_id");

-- CreateIndex
CREATE INDEX "supplier_ledger_entry_created_at_idx" ON "supplier_ledger_entry"("created_at");

-- CreateIndex
CREATE INDEX "stock_transaction_purchase_item_id_idx" ON "stock_transaction"("purchase_item_id");

-- CreateIndex
CREATE INDEX "stock_transaction_purchase_return_item_id_idx" ON "stock_transaction"("purchase_return_item_id");

-- AddForeignKey
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_purchase_item_id_fkey" FOREIGN KEY ("purchase_item_id") REFERENCES "purchase_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_purchase_return_item_id_fkey" FOREIGN KEY ("purchase_return_item_id") REFERENCES "purchase_return_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_item" ADD CONSTRAINT "purchase_item_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_item" ADD CONSTRAINT "purchase_item_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_charge" ADD CONSTRAINT "purchase_charge_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_opening_balance" ADD CONSTRAINT "supplier_opening_balance_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_opening_balance" ADD CONSTRAINT "supplier_opening_balance_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_opening_balance" ADD CONSTRAINT "supplier_opening_balance_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_method"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_allocation" ADD CONSTRAINT "supplier_payment_allocation_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "supplier_payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_allocation" ADD CONSTRAINT "supplier_payment_allocation_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_allocation" ADD CONSTRAINT "supplier_payment_allocation_opening_balance_id_fkey" FOREIGN KEY ("opening_balance_id") REFERENCES "supplier_opening_balance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_refund_method_id_fkey" FOREIGN KEY ("refund_method_id") REFERENCES "payment_method"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_item" ADD CONSTRAINT "purchase_return_item_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "purchase_return"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_item" ADD CONSTRAINT "purchase_return_item_purchase_item_id_fkey" FOREIGN KEY ("purchase_item_id") REFERENCES "purchase_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_item" ADD CONSTRAINT "purchase_return_item_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_ledger_entry" ADD CONSTRAINT "supplier_ledger_entry_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_ledger_entry" ADD CONSTRAINT "supplier_ledger_entry_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_ledger_entry" ADD CONSTRAINT "supplier_ledger_entry_supplier_payment_id_fkey" FOREIGN KEY ("supplier_payment_id") REFERENCES "supplier_payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_ledger_entry" ADD CONSTRAINT "supplier_ledger_entry_purchase_return_id_fkey" FOREIGN KEY ("purchase_return_id") REFERENCES "purchase_return"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_ledger_entry" ADD CONSTRAINT "supplier_ledger_entry_opening_balance_id_fkey" FOREIGN KEY ("opening_balance_id") REFERENCES "supplier_opening_balance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_ledger_entry" ADD CONSTRAINT "supplier_ledger_entry_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written: integrity rules Prisma does not model (docs/DATABASE_DESIGN.md §4) ──────────

-- Stock ledger: every movement has exactly one source line, and purchase movements point at
-- the matching document line.
ALTER TABLE "stock_transaction" DROP CONSTRAINT "stock_transaction_one_source";
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_one_source" CHECK (
  num_nonnulls("stock_adjustment_item_id", "purchase_item_id", "purchase_return_item_id") = 1
);
ALTER TABLE "stock_transaction" ADD CONSTRAINT "stock_transaction_purchase_source_type" CHECK (
  ("purchase_item_id" IS NOT NULL) = ("type" = 'PURCHASE_RECEIPT')
  AND ("purchase_return_item_id" IS NOT NULL) = ("type" = 'PURCHASE_RETURN')
);

-- Purchases ------------------------------------------------------------------------------------
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_amounts_non_negative" CHECK (
  "subtotal" >= 0 AND "discount_amount" >= 0 AND "charges_total" >= 0 AND "tax_amount" >= 0 AND "grand_total" >= 0
  AND "paid_amount" >= 0 AND "returned_amount" >= 0 AND "refunded_amount" >= 0
);
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_grand_total_formula" CHECK (
  "grand_total" = "subtotal" - "discount_amount" + "charges_total" + "tax_amount"
);
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_returned_within_total" CHECK ("returned_amount" <= "grand_total");
-- Never pay more than is owed (PUR-07): what is still due can't go below zero.
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_no_overpayment" CHECK (
  "grand_total" - "returned_amount" - "paid_amount" + "refunded_amount" >= 0
);
-- Only received purchases carry payments, returns and refunds.
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_money_only_when_received" CHECK (
  "status" = 'RECEIVED' OR ("paid_amount" = 0 AND "returned_amount" = 0 AND "refunded_amount" = 0)
);
-- The payment status always agrees with the amounts (PUR-07).
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_payment_status_derived" CHECK (
  "payment_status" = CASE
    WHEN "status" <> 'RECEIVED' THEN 'UNPAID'::"PaymentStatus"
    WHEN "grand_total" - "returned_amount" - "paid_amount" + "refunded_amount" <= 0 THEN 'PAID'::"PaymentStatus"
    WHEN "paid_amount" - "refunded_amount" > 0 THEN 'PARTIALLY_PAID'::"PaymentStatus"
    ELSE 'UNPAID'::"PaymentStatus"
  END
);
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_received_fields" CHECK (
  ("status" = 'RECEIVED') = ("received_at" IS NOT NULL) AND ("received_at" IS NULL) = ("received_by_id" IS NULL)
);
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_cancelled_fields" CHECK (
  ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)
  AND ("cancelled_at" IS NULL) = ("cancelled_by_id" IS NULL)
  AND ("cancelled_at" IS NULL) = ("cancel_reason" IS NULL)
  AND ("cancel_reason" IS NULL OR btrim("cancel_reason") <> '')
);
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_invoice_number_not_blank" CHECK (
  "supplier_invoice_number" IS NULL OR btrim("supplier_invoice_number") <> ''
);

ALTER TABLE "purchase_item" ADD CONSTRAINT "purchase_item_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "purchase_item" ADD CONSTRAINT "purchase_item_amounts_non_negative" CHECK (
  "unit_cost" >= 0 AND "discount_amount" >= 0 AND "line_total" >= 0 AND "landed_total" >= 0 AND "landed_unit_cost" >= 0
);
ALTER TABLE "purchase_item" ADD CONSTRAINT "purchase_item_line_total_formula" CHECK (
  "line_total" = round("quantity" * "unit_cost", 2) - "discount_amount"
);
ALTER TABLE "purchase_charge" ADD CONSTRAINT "purchase_charge_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "purchase_charge" ADD CONSTRAINT "purchase_charge_description_not_blank" CHECK (btrim("description") <> '');

-- A received or cancelled purchase is a record: only its payment running totals may change.
-- Purchases are never deleted (a draft is cancelled instead).
CREATE OR REPLACE FUNCTION purchase_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  running constant text[] := ARRAY['paid_amount', 'returned_amount', 'refunded_amount', 'payment_status', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Purchases are never deleted: cancel the draft instead';
  END IF;
  IF OLD."status" = 'CANCELLED' THEN
    RAISE EXCEPTION 'Purchase % is cancelled and can''t be changed', OLD."purchase_number";
  END IF;
  IF OLD."status" = 'RECEIVED' AND (to_jsonb(NEW) - running) IS DISTINCT FROM (to_jsonb(OLD) - running) THEN
    RAISE EXCEPTION 'Purchase % is received and can''t be changed', OLD."purchase_number"
      USING HINT = 'Correct it with a purchase return.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_guard BEFORE UPDATE OR DELETE ON "purchase"
  FOR EACH ROW EXECUTE FUNCTION purchase_guard();

-- Lines and charges can be changed only while their purchase is a draft.
CREATE OR REPLACE FUNCTION purchase_child_draft_only() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_status "PurchaseStatus";
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT "status" INTO parent_status FROM "purchase" WHERE "id" = OLD."purchase_id";
    IF parent_status IS DISTINCT FROM 'DRAFT' THEN
      RAISE EXCEPTION '% rows of a % purchase can''t be changed', TG_TABLE_NAME, lower(parent_status::text);
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT "status" INTO parent_status FROM "purchase" WHERE "id" = NEW."purchase_id";
    IF parent_status IS DISTINCT FROM 'DRAFT' THEN
      RAISE EXCEPTION '% rows of a % purchase can''t be changed', TG_TABLE_NAME, lower(parent_status::text);
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER purchase_item_draft_only BEFORE INSERT OR UPDATE OR DELETE ON "purchase_item"
  FOR EACH ROW EXECUTE FUNCTION purchase_child_draft_only();
CREATE TRIGGER purchase_charge_draft_only BEFORE INSERT OR UPDATE OR DELETE ON "purchase_charge"
  FOR EACH ROW EXECUTE FUNCTION purchase_child_draft_only();

-- Opening balances and payments ----------------------------------------------------------------
ALTER TABLE "supplier_opening_balance" ADD CONSTRAINT "supplier_opening_balance_amounts" CHECK (
  "amount" > 0 AND "paid_amount" >= 0 AND "paid_amount" <= "amount"
);
ALTER TABLE "supplier_opening_balance" ADD CONSTRAINT "supplier_opening_balance_void_fields" CHECK (
  ("voided_at" IS NULL) = ("voided_by_id" IS NULL) AND ("voided_at" IS NULL) = ("void_reason" IS NULL)
  AND ("voided_at" IS NULL OR "paid_amount" = 0)
  AND ("void_reason" IS NULL OR btrim("void_reason") <> '')
);

ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_void_fields" CHECK (
  ("status" = 'VOIDED') = ("voided_at" IS NOT NULL)
  AND ("voided_at" IS NULL) = ("voided_by_id" IS NULL) AND ("voided_at" IS NULL) = ("void_reason" IS NULL)
  AND ("void_reason" IS NULL OR btrim("void_reason") <> '')
);

ALTER TABLE "supplier_payment_allocation" ADD CONSTRAINT "supplier_payment_allocation_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "supplier_payment_allocation" ADD CONSTRAINT "supplier_payment_allocation_one_target" CHECK (
  num_nonnulls("purchase_id", "opening_balance_id") = 1
);

-- Only the running paid amount and the void fields of an opening balance may change.
CREATE OR REPLACE FUNCTION supplier_opening_balance_guard() RETURNS trigger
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
CREATE TRIGGER supplier_opening_balance_guard BEFORE UPDATE OR DELETE ON "supplier_opening_balance"
  FOR EACH ROW EXECUTE FUNCTION supplier_opening_balance_guard();

-- A posted payment can only be voided (once); it is never edited or deleted (PUR-08).
CREATE OR REPLACE FUNCTION supplier_payment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  void_fields constant text[] := ARRAY['status', 'voided_at', 'voided_by_id', 'void_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Supplier payments are never deleted: void the payment instead';
  END IF;
  IF OLD."status" <> 'POSTED' OR NEW."status" <> 'VOIDED'
     OR (to_jsonb(NEW) - void_fields) IS DISTINCT FROM (to_jsonb(OLD) - void_fields) THEN
    RAISE EXCEPTION 'Supplier payment % can only be voided, not changed', OLD."payment_number";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER supplier_payment_guard BEFORE UPDATE OR DELETE ON "supplier_payment"
  FOR EACH ROW EXECUTE FUNCTION supplier_payment_guard();

-- Returns --------------------------------------------------------------------------------------
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_amounts" CHECK (
  "total_amount" > 0 AND "credit_amount" >= 0 AND "refund_amount" >= 0
  AND "total_amount" = "credit_amount" + "refund_amount"
);
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_refund_method" CHECK (
  ("refund_amount" > 0) = ("refund_method_id" IS NOT NULL)
  AND ("refund_reference" IS NULL OR "refund_amount" > 0)
);
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_reason_not_blank" CHECK (btrim("reason") <> '');
ALTER TABLE "purchase_return_item" ADD CONSTRAINT "purchase_return_item_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "purchase_return_item" ADD CONSTRAINT "purchase_return_item_amounts_non_negative" CHECK (
  "unit_cost" >= 0 AND "line_total" >= 0
);

-- Supplier account -----------------------------------------------------------------------------
ALTER TABLE "supplier_ledger_entry" ADD CONSTRAINT "supplier_ledger_entry_sign" CHECK (
  ("type" IN ('OPENING_BALANCE', 'PURCHASE', 'PAYMENT_VOID', 'REFUND') AND "amount" > 0)
  OR ("type" IN ('OPENING_BALANCE_VOID', 'PAYMENT', 'RETURN') AND "amount" < 0)
);
ALTER TABLE "supplier_ledger_entry" ADD CONSTRAINT "supplier_ledger_entry_one_source" CHECK (
  num_nonnulls("purchase_id", "supplier_payment_id", "purchase_return_id", "opening_balance_id") = 1
  AND CASE "type"
    WHEN 'PURCHASE' THEN "purchase_id" IS NOT NULL
    WHEN 'PAYMENT' THEN "supplier_payment_id" IS NOT NULL
    WHEN 'PAYMENT_VOID' THEN "supplier_payment_id" IS NOT NULL
    WHEN 'RETURN' THEN "purchase_return_id" IS NOT NULL
    WHEN 'REFUND' THEN "purchase_return_id" IS NOT NULL
    ELSE "opening_balance_id" IS NOT NULL
  END
);
ALTER TABLE "supplier_ledger_entry" ADD CONSTRAINT "supplier_ledger_entry_description_not_blank" CHECK (btrim("description") <> '');

-- History tables are append-only: corrections are new rows (voids, returns). TRUNCATE is blocked
-- too, on these and on the purchase tables.
CREATE TRIGGER supplier_ledger_entry_append_only BEFORE UPDATE OR DELETE ON "supplier_ledger_entry"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER supplier_payment_allocation_append_only BEFORE UPDATE OR DELETE ON "supplier_payment_allocation"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER purchase_return_append_only BEFORE UPDATE OR DELETE ON "purchase_return"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER purchase_return_item_append_only BEFORE UPDATE OR DELETE ON "purchase_return_item"
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER supplier_ledger_entry_no_truncate BEFORE TRUNCATE ON "supplier_ledger_entry"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER supplier_payment_allocation_no_truncate BEFORE TRUNCATE ON "supplier_payment_allocation"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER supplier_payment_no_truncate BEFORE TRUNCATE ON "supplier_payment"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER supplier_opening_balance_no_truncate BEFORE TRUNCATE ON "supplier_opening_balance"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER purchase_return_no_truncate BEFORE TRUNCATE ON "purchase_return"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER purchase_return_item_no_truncate BEFORE TRUNCATE ON "purchase_return_item"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER purchase_no_truncate BEFORE TRUNCATE ON "purchase"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER purchase_item_no_truncate BEFORE TRUNCATE ON "purchase_item"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER purchase_charge_no_truncate BEFORE TRUNCATE ON "purchase_charge"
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
