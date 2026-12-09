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
| SAL-01 | The client sends product IDs, quantities, requested discounts and payments only; there is no price field. The server loads current selling prices and tax rates, applies the discount rules and computes all totals. The till also sends the total it showed (`expectedTotal`): if the server's total differs (a price or tax rate changed meanwhile), the sale is refused with `PRICES_CHANGED` and the till refreshes, so the customer is never charged an amount the cashier didn't show. |
| SAL-02 | A sale completes only if **every** line has enough available stock at the sale location. Otherwise nothing is saved and the response lists **all** the short products (with what is left). Stock never goes negative. |
| SAL-03 | A sale is one DB transaction: number allocation, stock decrement, cost snapshot, items, payments, customer ledger entries (registered customers) and audit log. |
| SAL-04 | Each sale request carries an `idempotencyKey`. A repeated request returns the original sale and never creates a second one, even when both arrive at once. The same key from another user is refused. |
| SAL-05 | Discounts (line or bill) up to `sales.maxDiscountPercent` (setting, **default 10%**) are allowed for anyone with `sales.create`. A line's discount is its own discount plus its share of the bill discount, as a percentage of its price (one cent of rounding slack). Larger discounts need `sales.discount_override` (owner/manager) and are recorded in the audit log. A discount can never exceed what it discounts. Selling below cost is allowed but recorded in the audit log; users who may see costs get a warning at the till. **(default)** |
| SAL-06 | Price, tax rate, cost (the average cost the units left at) and product name/SKU are snapshotted on `SaleItem`. Later price, cost or rate changes never alter past sales. |
| SAL-07 | Walk-in sales (no customer) must be paid in full. Credit needs a registered customer and an explicit choice at the till ("put the rest on the account"); otherwise the payments must cover the bill. The credit rules are CRD-03 and CRD-08. Inactive customers can't be sold to. |
| SAL-08 | Split payments are allowed (up to 5, e.g. part cash, part card); they must add up to the bill exactly. Only cash can be handed over in excess: the tendered amount and the change are recorded. |
| SAL-09 | Voiding a completed sale requires `sales.void` (owner/manager) and a reason. It puts each line's stock back at the exact cost it left at (a `SALE_VOID` movement pointing at the `SALE` movement it reverses) and marks the sale `VOIDED`; the sale stays in the history. Voiding is only allowed **on the day of the sale** (shop timezone) and if no returns exist against it; otherwise a return must be used, so a closed day's takings never change. A voided sale is final. **(default)** |
| SAL-10 | Tax is computed per line from the product's tax rate, otherwise the default rate, otherwise 0. **Default: tax disabled (0%)** until configured. Prices either include tax (tax is worked out of the price: `net × r / (100 + r)`) or exclude it (added on top), per the `tax` setting. Tax is on the amount after discounts. |
| SAL-11 | Rounding: each line is rounded half-up to 2 decimals; the document total is the sum of the rounded lines. The bill discount is shared across lines by value in whole cents (largest remainder), so the shares add up exactly. |
| SAL-12 | A product can be sold only if it is active, not archived and has a selling price above 0 (`PRICE_NOT_SET` otherwise). Products sold in whole units can't be sold in fractions. |
| SAL-13 | Sale amounts and lines can't be edited or deleted (DB guard triggers). Only the running returned / refunded amounts and the payment status change, or the sale is voided once. Corrections are returns. |
| SAL-14 | Costs and profit are shown only to users with `products.view_cost` (sale detail) or `reports.financial` (dashboard profit). |

## Customer credit (CRD)

| ID | Rule |
|---|---|
| CRD-01 | A customer's balance is **never stored or overwritten**. It is `SUM(CustomerLedgerEntry.amount)`. A reconciliation check compares it with what the open invoices and opening balances say is owed. |
| CRD-02 | Ledger entries (+ means the customer owes more): SALE (+grand total, every registered-customer sale), SALE_PAYMENT (− paid at the till), PAYMENT (− a later customer payment), RETURN (− return value), REFUND (+ money handed back), OPENING_BALANCE (+). Each has an exact mirror when undone: SALE_VOID (−), SALE_VOID_REFUND (+), PAYMENT_VOID (+), OPENING_BALANCE_VOID (−). Rows are append-only (DB trigger). |
| CRD-03 | A credit sale is blocked if (current balance + the new amount on account) > credit limit (`CREDIT_LIMIT_EXCEEDED`). A customer with no credit limit cannot buy on credit at all (`NO_CREDIT_ACCOUNT`, no override: set a limit first). A user with `credit.override` may exceed the limit and must give a reason, which is audit-logged. The customer row is locked for the check, so two tills can't both use the last of a limit. **(default)** |
| CRD-04 | Customer payments are partial or full. They go to the oldest open invoices first (opening balance first, then sales by date) by default, or the user splits them by hand. A payment can't be more than is owed (`OVERPAYMENT`): there is no floating account credit, and change is given back instead. A payment can't be dated in the future. |
| CRD-05 | Invoice due date = sale date (shop timezone) + customer `creditDays` (or `sales.defaultCreditDays`), stored on the sale. An invoice is overdue when something is still owed on it after its due date. Ageing buckets: current, 1–30, 31–60, 61–90 and 90+ days overdue. |
| CRD-06 | The account statement shows ledger rows with a running balance for any date range (default: the last 90 days), starting from the balance before the range. It can be printed as an A4 statement. |
| CRD-07 | Payments are never deleted. A wrong payment or a bounced cheque is voided with a reason, which needs `customer_payments.void`: its allocations stop counting and a PAYMENT_VOID row reverses it. A sale that has customer payments against it can't be voided (`SALE_HAS_PAYMENTS`): void the payments first, or take a return. |
| CRD-08 | Credit hold: while the customer has overdue invoices, new credit is refused (`CUSTOMER_OVERDUE`) when the setting `sales.blockCreditWhenOverdue` is on (**default on**). `credit.override` may allow it with a reason. Cash sales are never blocked. |
| CRD-09 | Opening balance: what a customer owed before the shop started using the system, entered with `credit.adjust` (amount, as-of date, due date defaulting to as-of + credit days). It is paid like an invoice and counts towards the limit. It can be voided only while nothing has been paid against it. |

## Returns (RET)

| ID | Rule |
|---|---|
| RET-01 | Every sales return references the original sale and sale lines. The returned quantity per line cannot exceed sold − already returned. |
| RET-02 | The return value per unit is what the customer paid for it (the line total ÷ the quantity sold, after discounts, tax included). It is never the current price. Returning everything left of a line gives back exactly what is left of its total, tax and cost, so a line returned in parts refunds exactly what it cost. |
| RET-03 | Sellable returns go back to MAIN at the original unit cost (exact COGS reversal). Damaged returns go to DAMAGED. |
| RET-04 | Settlement: the return first reduces what is still owed on that sale (credit, a RETURN ledger row); only the rest is refunded (a REFUND ledger row), and the refund method is required. A sale paid in full is refunded in full. The till suggests the method most of the bill was paid with. |
| RET-05 | A purchase return references the original purchase and lines. Quantity ≤ received − already returned, and it must be available at the chosen location (MAIN or DAMAGED). It leaves at the original landed cost. |
| RET-06 | A purchase return first reduces what is still owed on its purchase (credit). Any value beyond that was already paid, so the supplier must refund it, and the refund method is required. The shop never holds a floating supplier credit. Returning the last units of a line credits exactly the value left on that line. |
| RET-07 | Returns require a reason and the `returns.sales` or `returns.purchases` permission. |
| RET-08 | Customer returns are accepted for `sales.returnWindowDays` days after the sale (setting, **default 0 = no limit**). After that only users with `sales.void` (managers) can take the return, and the audit log records it. Voided sales can't be returned. A product archived after the sale must be restored before it can come back into stock. |

## Reporting & costing (RPT)

| ID | Rule |
|---|---|
| RPT-01 | Costing method: **weighted average cost per product per location**. |
| RPT-02 | Revenue = Σ completed sale totals (excluding tax) − Σ sales return values. Voided sales are excluded. |
| RPT-03 | COGS = Σ sale line costs − Σ return line costs (sellable and damaged both reverse COGS; damaged then becomes a stock loss if written off). |
| RPT-04 | Gross profit = Revenue − COGS. Stock losses (write-offs, missing) are reported separately. |
| RPT-05 | Day, week and month boundaries use the shop timezone (default Asia/Colombo). |
| RPT-06 | Every dashboard and report figure comes from database queries. There are no hardcoded or mock values. |
| RPT-07 | A report needs `reports.operational` (or `reports.financial`) **and** the view permission of the module its figures come from (`sales.view`, `purchases.view`, `inventory.view`; sales by customer also `customers.view`). Financial reports and stock valuation need `reports.financial`, which the owner and manager have by default. Without it, cost, COGS, profit and value columns are removed on the server (never just hidden). Cashiers cannot see costs. |
| RPT-08 | A report period is two shop-local dates, both inclusive. A sale counts on the day it was completed; a return on the day it was taken back (not the sale's day). Voided sales are left out of every figure and only counted separately. |
| RPT-09 | Net sales = completed sale totals − return values, tax included; revenue is net sales without tax (RPT-02). Sales by staff member count a return against the cashier who made the original sale. |
| RPT-10 | Takings by payment method = payments on completed sales (change already given back) + customer payments received on account − refunds, by the method used. Purchases on credit and sales on account are not money taken. |
| RPT-11 | Stock valuation is quantity × weighted average cost per location. A past date is rebuilt from the append-only stock ledger (the last movement before the end of that day). Retail value is only shown for today (past selling prices are not kept). |
| RPT-12 | Slow-moving stock: products with sellable stock and no completed sale in the last N days (30, 60, 90, 180 or 365). Products whose stock first arrived within those days are left out (they haven't had the chance to sell). |
| RPT-13 | Exports and print pages show the same document as the screen (same figures, filters and sort). Exports are rate-limited and audited, and never contain formulas. |

## Vehicles (VEH)

| ID | Rule |
|---|---|
| VEH-01 | Makes, models and engines belong to the shop. The starter makes are created only on a fresh install (no makes yet); running the seed again never brings back a make the shop renamed, deactivated or deleted. |
| VEH-02 | A make, model or engine can be deleted only while no vehicle uses it (deleting a make also deletes its models, which then have no vehicles either). Anything in use is deactivated instead: it disappears from the lists for new vehicles but keeps every existing fitment. Deletions are audited and need `products.manage`. |
| VEH-03 | A make, model or engine missing from the lists can be added from inside the vehicle form, and is selected at once. |

## Users & audit (USR)

| ID | Rule |
|---|---|
| USR-01 | Only users with `users.manage` (owner) can create, deactivate or change roles. The last active owner cannot be deactivated or demoted. |
| USR-02 | Inactive users are rejected on every request, even with a still-valid token. |
| USR-03 | These are audit-logged: login, logout, user and role/permission changes, product create/update/archive, price changes, purchases (receive/cancel), sales (complete/void), adjustments, payments (record/void), returns, settings changes. |
| USR-04 | Nobody, including the owner, can edit or delete audit logs through the application. This is enforced by a DB trigger. |
| USR-05 | Audit logging is on in production. Only `AUDIT_LOG_ENABLED="false"` (development only) turns it off; a missing or misspelled value keeps it on. *(Phase 8)* |
| USR-06 | Rate limits (per user unless noted): sign-in 10 per 5 min per IP and per email; reset emails 5 per 15 min per IP and per email; own password change 5 per 15 min; user and role administration 30 per 5 min; and at most 600 changes of any kind per 5 min. A limited request answers 429 with the seconds to wait and changes nothing. *(Phase 8)* |
| USR-07 | The shop can create its own roles with any set of permissions (often copied from an existing role), rename them and delete them while no user, active or deactivated, holds them. Built-in roles can't be renamed or deleted; their permissions can be changed, except the owner role, which always has everything. Names are unique ignoring case and spacing; at most 50 roles. Every change is audited (`role.created`, `role.updated`, `role.deleted`, `role.permissions_changed`). |
| USR-08 | A role must also hold what its permissions need (e.g. voiding sales needs viewing sales; receiving purchases needs viewing purchases, suppliers and products). The list is `PERMISSION_REQUIRES` in `src/lib/permissions/keys.ts`; saving a role without them is refused. |
| USR-09 | Nobody can change the permissions of the role they hold. Someone who is not an owner can only grant or remove permissions they have themselves. |
| USR-10 | Someone who is not an owner can only give users a role whose permissions they have themselves, and can't edit, deactivate or set the password of a user whose role has more rights than theirs. |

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
