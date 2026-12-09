-- Phase 8 index review (EXPLAIN at 20k products / 200k sale lines): account payments and supplier
-- payments are selected by business date in the payment-method, cash and profit reports.
-- Every other hot query already had a suitable index.

-- CreateIndex
CREATE INDEX "customer_payment_received_on_idx" ON "customer_payment"("received_on");

-- CreateIndex
CREATE INDEX "supplier_payment_paid_on_idx" ON "supplier_payment"("paid_on");
