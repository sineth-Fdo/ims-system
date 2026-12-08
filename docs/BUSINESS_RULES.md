# Business Rules

Each rule has an ID so tests can reference it (e.g. `it('STK-03: ...')`). Rules marked **(default)** are sensible defaults that the owner can confirm or change. See the open questions in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md#open-questions).

## Stock (STK)

| ID | Rule |
|---|---|
| STK-01 | Stock changes **only** through a stock transaction created by a received purchase, completed sale, sale void, return or stock adjustment. Editing a product can never change stock. |
| STK-02 | Every stock change writes exactly one `StockTransaction` per product/location affected, in the same DB transaction as the document, with the user, type, reason, source line and timestamp. |
| STK-03 | Stock may never go negative. This is enforced by the atomic conditional update and the DB CHECK. **(default: no override, not even for the owner)** |
| STK-04 | Stock transactions are never edited or deleted. Mistakes are corrected by a reversal or adjustment transaction. |
| STK-05 | Opening stock is entered as an `OPENING` adjustment with a unit cost. It is allowed per product only while that product has no other movements. |
| STK-06 | Adjustments (count correction, missing, found, damage, write-off) require the `inventory.adjust` permission and a reason. Decreases are checked against available stock. |
| STK-07 | Damaged stock is moved from MAIN to the DAMAGED location. It is not sellable but is still counted in valuation until written off or returned to the supplier. |
| STK-08 | A product is low stock when available (MAIN) quantity ≤ `reorderLevel`, and out of stock when it is 0. The default reorder level comes from settings. |
| STK-09 | Inactive or archived products cannot be sold or purchased. Their history remains. |
| STK-10 | Quantities must be whole numbers unless `allowFractionalQty` is set on the product. |
| STK-11 | A product that still has stock (in any location) can't be archived. Adjust or sell it to zero first, or mark it inactive. Archived products can't be adjusted. *(added in Phase 3)* |
| STK-12 | Only users with `products.view_cost` may type a unit cost (opening or found stock). For anyone else, stock comes in at the current average cost, else the product's purchase price. *(added in Phase 3)* |

## Purchases (PUR)

| ID | Rule |
|---|---|
| PUR-01 | Purchases start as `DRAFT`. Drafts can be edited freely and do not affect stock or supplier balance. |
| PUR-02 | **Receiving** (DRAFT → RECEIVED) is atomic. It increases stock per line, updates WAC with the landed unit cost, writes stock transactions, posts a `PURCHASE` supplier ledger entry and records any payment made at receipt. |
| PUR-03 | All purchase totals are computed on the server: line total = qty × unit cost − line discount; then subtotal − invoice discount + charges + tax = grand total. Client totals are ignored. |
| PUR-04 | Additional charges, purchase tax and the invoice-level discount are allocated to lines by line value (by quantity if every line is free) to get the landed unit cost. Allocation is in whole cents, so the lines' landed totals add up to the grand total exactly. *(confirmed in Phase 4)* |
| PUR-05 | Only drafts can be cancelled. A received purchase is corrected with a purchase return, never by cancelling or editing it. |
| PUR-06 | The same supplier invoice number cannot be recorded twice for one supplier (ignoring case and spaces). Cancelled purchases don't count. |
| PUR-07 | Payment status is derived: still owed = grand total − returns − payments + refunds. PAID if still owed ≤ 0; PARTIALLY_PAID if payments − refunds > 0; otherwise UNPAID. Overpayment is rejected (the database enforces both). |
| PUR-08 | Supplier payments can be partial, can cover several purchases (allocation) and are voided only by a reversal. Without a manual split, a payment goes to the oldest bills first (opening balance, then purchases by date received). |
| PUR-09 | Each supplier may have one opening balance (what was owed before using the system). It is paid like a bill and can be voided only while nothing has been paid against it. *(added in Phase 4)* |
| PUR-10 | Due date: entered on the purchase, else the supplier's payment terms counted from the invoice date (or the day received). A bill is overdue when something is still owed after its due date, in the shop's timezone. *(added in Phase 4)* |
| PUR-11 | One purchase is one delivery: it is received in full. Short or wrong deliveries are corrected by editing the draft before receiving, or with a return. *(added in Phase 4)* |
| PUR-12 | Receiving sets the product's purchase price to the landed unit cost. Inactive suppliers can't be bought from; archived products can't be purchased. *(added in Phase 4)* |
| PUR-13 | Paying at receipt needs `supplier_payments.manage` as well as `purchases.manage`. Purchase prices and supplier balances are visible with `purchases.view`. *(added in Phase 4)* |

## Sales / POS (SAL)

| ID | Rule |
|---|---|
| SAL-01 | The client sends product IDs, quantities, requested discounts and payments only. The server loads current selling prices, applies the discount rules and computes all totals. |
| SAL-02 | A sale completes only if **every** line has enough available stock at the sale location. Otherwise nothing is saved and the response lists the short products. |
| SAL-03 | A sale is one DB transaction: number allocation, stock decrement, cost snapshot, items, payments, ledger entries and audit log. |
| SAL-04 | Each sale request carries an `idempotencyKey`. A repeated request returns the original sale and never creates a second one. |
| SAL-05 | Discounts (line or invoice) up to `sales.maxDiscountPercent` (setting, **default 10%**) are allowed for anyone with `sales.create`. Larger discounts need `sales.discount.override` (owner/manager). Selling below cost triggers a warning, not a block. **(default)** |
| SAL-06 | Price and cost are snapshotted on `SaleItem`. Later price changes never alter past sales. |
| SAL-07 | Walk-in sales (no customer) must be paid in full. Credit needs a registered customer. |
| SAL-08 | Split payments are allowed (e.g. part cash, part card). For cash, tendered amount and change are recorded. |
| SAL-09 | Voiding a completed sale requires `sales.void` (owner/manager) and a reason. It creates reversal stock transactions and reversal ledger entries and marks the sale `VOIDED`. Voiding is only allowed if no returns or payment allocations exist against the sale; otherwise a return must be used. **(default)** |
| SAL-10 | Tax is computed per line from the product's tax rate or the default rate. **Default: tax disabled (0%)** until configured. |
| SAL-11 | Rounding: each line is rounded half-up to 2 decimals; the document total is the sum of the rounded lines. |

## Customer credit (CRD)

| ID | Rule |
|---|---|
| CRD-01 | A customer's balance is **never stored or overwritten**. It is `SUM(CustomerLedgerEntry.amount)`. |
| CRD-02 | Ledger entries: SALE (+grand total, for registered customers), PAYMENT (− for each payment at sale or later), SALE_RETURN (− credit value), REFUND (+ cash refunded against credit), ADJUSTMENT (± with the `credit.adjust` permission and a reason), REVERSAL (mirror of a voided entry). |
| CRD-03 | A credit sale is blocked if (current balance + new unpaid amount) > credit limit. A customer with no credit limit cannot buy on credit. A user with `credit.override` may exceed the limit and must give a reason, which is audit-logged. **(default)** |
| CRD-04 | Customer payments are partial or full. They are allocated to the oldest open invoices first by default, and the user can choose allocations. Unallocated surplus stays as an account credit (negative balance). |
| CRD-05 | Invoice due date = sale date + customer `creditDays` (or the default from settings). An invoice is overdue when it has an outstanding amount after its due date. |
| CRD-06 | The account statement shows ledger rows with a running balance for any date range, with an opening balance. |
| CRD-07 | Payments are never deleted. Mistakes are voided with a reversal entry, which needs `payments.void`. |

## Returns (RET)

| ID | Rule |
|---|---|
| RET-01 | Every sales return references the original sale and sale lines. The returned quantity per line cannot exceed sold − already returned. |
| RET-02 | The return value per unit is the original net unit price (after discount and tax share). It is never the current price. |
| RET-03 | Sellable returns go back to MAIN at the original unit cost (exact COGS reversal). Damaged returns go to DAMAGED. |
| RET-04 | Settlement: for a credit customer, the return first reduces their outstanding balance (ACCOUNT_CREDIT); otherwise it is a cash refund. Walk-in returns are always cash refunds. |
| RET-05 | A purchase return references the original purchase and lines. Quantity ≤ received − already returned, and it must be available at the chosen location (MAIN or DAMAGED). It leaves at the original landed cost. |
| RET-06 | A purchase return first reduces what is still owed on its purchase (credit). Any value beyond that was already paid, so the supplier must refund it, and the refund method is required. The shop never holds a floating supplier credit. Returning the last units of a line credits exactly the value left on that line. |
| RET-07 | Returns require a reason and the `returns.sales` or `returns.purchases` permission. |

## Reporting & costing (RPT)

| ID | Rule |
|---|---|
| RPT-01 | Costing method: **weighted average cost per product per location**. |
| RPT-02 | Revenue = Σ completed sale totals (excluding tax) − Σ sales return values. Voided sales are excluded. |
| RPT-03 | COGS = Σ sale line costs − Σ return line costs (sellable and damaged both reverse COGS; damaged then becomes a stock loss if written off). |
| RPT-04 | Gross profit = Revenue − COGS. Stock losses (write-offs, missing) are reported separately. |
| RPT-05 | Day, week and month boundaries use the shop timezone (default Asia/Colombo). |
| RPT-06 | Every dashboard and report figure comes from database queries. There are no hardcoded or mock values. |
| RPT-07 | Financial reports (profit, cost, valuation) require `reports.financial`, which the owner and manager have by default. Cashiers cannot see costs. |

## Users & audit (USR)

| ID | Rule |
|---|---|
| USR-01 | Only users with `users.manage` (owner) can create, deactivate or change roles. The last active owner cannot be deactivated or demoted. |
| USR-02 | Inactive users are rejected on every request, even with a still-valid token. |
| USR-03 | These are audit-logged: login, logout, user and role/permission changes, product create/update/archive, price changes, purchases (receive/cancel), sales (complete/void), adjustments, payments (record/void), returns, settings changes. |
| USR-04 | Nobody, including the owner, can edit or delete audit logs through the application. This is enforced by a DB trigger. |

## Default role permissions

| Permission area | Owner | Manager | Cashier | Stock Mgr |
|---|:-:|:-:|:-:|:-:|
| Users, roles, settings | ✔ | | | |
| Products / categories / brands / vehicles (manage) | ✔ | ✔ | view | ✔ |
| Suppliers (manage) | ✔ | ✔ | | view |
| Customers (manage) | ✔ | ✔ | ✔ | |
| Purchases (create/receive) | ✔ | ✔ | | ✔ |
| Supplier payments | ✔ | ✔ | | |
| Sales / POS | ✔ | ✔ | ✔ | |
| Sale discount override, void | ✔ | ✔ | | |
| Customer payments | ✔ | ✔ | ✔ | |
| Credit limit override / credit adjust | ✔ | ✔ | | |
| Stock adjustments | ✔ | ✔ | | ✔ |
| Stock history | ✔ | ✔ | view | ✔ |
| Sales returns | ✔ | ✔ | ✔ | |
| Purchase returns | ✔ | ✔ | | ✔ |
| Reports (operational) | ✔ | ✔ | | stock only |
| Reports (financial: cost, profit, valuation) | ✔ | ✔ | | |
| Audit logs | ✔ | | | |
