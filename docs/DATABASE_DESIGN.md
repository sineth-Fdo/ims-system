# Database Design

PostgreSQL (Supabase), managed by Prisma migrations. Prisma models use PascalCase and the tables are mapped to snake_case (`@@map`). All primary keys are UUIDs (`gen_random_uuid()`) unless noted.

## 1. Conventions

| Concern | Rule |
|---|---|
| Primary keys | `uuid` everywhere. `AuditLog` uses `bigint identity` because it is high-volume and ordered |
| Money | `numeric(14,2)`. Unit cost and average cost use `numeric(14,4)`. No float or real types anywhere |
| Quantity | `numeric(12,3)`, with fractional input controlled per product |
| Timestamps | `timestamptz`. `createdAt default now()`, and `updatedAt` on mutable tables |
| Soft delete | Master data uses `isActive` / `archivedAt`. Documents use a status (`CANCELLED`, `VOIDED`). Ledgers are **never** updated or deleted (enforced by trigger) |
| Who did it | `createdById` / `…ById` FKs to `UserProfile` on every business record |
| Human-readable numbers | `INV-2026-000123`, `PO-…`, `GRN-…`, `RCP-…`, `SR-…`, `PR-…`, `ADJ-…`, allocated from `DocumentSequence` |
| Search | The `pg_trgm` extension, with GIN trigram indexes on product name, SKU, part numbers, customer name and phone |
| RLS | Enabled on every table with **no policies**, which blocks the Supabase Data API. Prisma's role bypasses RLS |
| Uniqueness with nullable columns | Postgres 15 `NULLS NOT DISTINCT` or partial unique indexes, written in migration SQL where Prisma can't express them |

## 2. Entity overview

```mermaid
erDiagram
  Role ||--o{ RolePermission : grants
  Permission ||--o{ RolePermission : ""
  Role ||--o{ UserProfile : has
  Branch ||--o{ InventoryLocation : contains

  Category ||--o{ Category : parent
  Category ||--o{ Product : classifies
  Brand ||--o{ Product : makes
  Product ||--o{ ProductImage : has
  Product ||--o{ ProductPartNumber : "OEM/alt numbers"
  VehicleMake ||--o{ VehicleModel : ""
  VehicleModel ||--o{ Vehicle : "variants"
  VehicleEngine ||--o{ Vehicle : powers
  Product ||--o{ VehicleCompatibility : fits
  Vehicle ||--o{ VehicleCompatibility : ""

  Product ||--o{ InventoryLevel : "stock per location"
  InventoryLocation ||--o{ InventoryLevel : ""
  Product ||--o{ StockTransaction : ledger
  StockAdjustment ||--o{ StockAdjustmentItem : ""

  Supplier ||--o{ Purchase : ""
  Purchase ||--o{ PurchaseItem : ""
  Purchase ||--o{ PurchaseCharge : ""
  Supplier ||--o{ SupplierPayment : ""
  SupplierPayment ||--o{ SupplierPaymentAllocation : ""
  Purchase ||--o{ SupplierPaymentAllocation : ""
  Purchase ||--o{ PurchaseReturn : ""
  PurchaseReturn ||--o{ PurchaseReturnItem : ""
  Supplier ||--o{ SupplierLedgerEntry : ""

  Customer ||--o{ Sale : ""
  Sale ||--o{ SaleItem : ""
  Sale ||--o{ SalePayment : ""
  PaymentMethod ||--o{ SalePayment : ""
  Customer ||--o{ CustomerPayment : ""
  CustomerPayment ||--o{ CustomerPaymentAllocation : ""
  Sale ||--o{ CustomerPaymentAllocation : ""
  Sale ||--o{ SalesReturn : ""
  SalesReturn ||--o{ SalesReturnItem : ""
  Customer ||--o{ CustomerLedgerEntry : ""
```

## 3. Tables

### 3.1 Identity & access
**UserProfile.** `id` (= `auth.users.id`, no default), `fullName`, `email` (unique), `phone?`, `roleId` → Role, `isActive`, `lastLoginAt?`, `createdById?`, timestamps.
Auth credentials stay in Supabase's `auth` schema. We never copy passwords.

**Role.** `key` (unique and permanent: `owner`, `manager`, `cashier`, `stock_manager` for the built-in roles, `custom_<name>[_n]` for roles the shop creates; a CHECK forces the `custom_` prefix on non-system roles), `name`, `normalizedName` (unique: lower-cased, spaces collapsed, so names can't differ only by case), `description`, `isSystem`. Custom roles can be renamed and deleted while nobody holds them (the user's FK is `RESTRICT`). *(Custom roles added after Phase 8.)*
**Permission.** `key` (unique, e.g. `sales.create`), `module`, `description`.
**RolePermission.** PK (`roleId`, `permissionId`).

### 3.2 Organization (multi-branch ready)
**Branch.** `code` (unique), `name`, `address`, `phone`, `isDefault`, `isActive`.
**InventoryLocation.** `branchId`, `code`, `name`, `type` enum `SELLABLE | DAMAGED | WAREHOUSE`, `isDefault`, `isActive`; unique(`branchId`, `code`).

v1 seeds **Main Shop** with two locations: `MAIN` (SELLABLE, default) and `DAMAGED` (quarantine).
*Decision:* "Warehouse" is a location type rather than a separate table. A location is anywhere stock can sit. A branch groups locations and owns documents (sales and purchases carry `branchId` + `locationId`).

### 3.3 Catalog
**Category.** `parentId?` (self-FK), `name`, `slug` (unique), `description?`, `sortOrder`, `isActive`. The slug is the lower-cased path (`engine/filters`), so its uniqueness also makes names unique under one parent, ignoring case, at the top level too. *(Built this way in Phase 2 instead of a NULLS NOT DISTINCT index, which Prisma can't model.)* Two levels only (category → subcategory), enforced by the service. A product links to one category node, normally a subcategory. Filtering by a top-level category includes its subcategories.

**Brand.** `name`, `normalizedName` (unique; lower-cased, spaces collapsed), `isActive`. *(A stored normalized column instead of a `lower(name)` expression index, for the same Prisma reason.)*

**Product.**

| Column | Type | Notes |
|---|---|---|
| sku | text, **unique** | Shop's own code, normalized to uppercase |
| barcode | text?, unique | Reserved for the future barcode feature |
| name, description | text | |
| categoryId, brandId | FK? | |
| manufacturerPartNumber | text? | As printed on the part |
| mpnNormalized | text? | Uppercase, with spaces, dashes and dots removed, for matching |
| unit | text | `pcs`, `set`, `L`, `m`… |
| allowFractionalQty | bool | Default false |
| sellingPrice | numeric(14,2) | Current list price. Sales snapshot it |
| purchasePrice | numeric(14,2) | **Reference/last purchase price only.** Never used for profit (see §7) |
| reorderLevel | numeric(12,3) | Low-stock threshold. Default comes from settings |
| taxRateId | FK? | Added in Phase 5 with the `TaxRate` table |
| status | enum `ACTIVE | INACTIVE` | |
| archivedAt | timestamptz? | |

There is **no stock column on Product.** Stock lives in `InventoryLevel` and is changed only by inventory transactions.
Duplicate part numbers: unique(`brandId`, `mpnNormalized`) where both are non-null. The same OEM number from two different brands is legitimate (genuine vs aftermarket). The same number twice for one brand is a duplicate. The UI warns on any MPN match across brands before saving.

**ProductPartNumber.** `productId`, `partNumber`, `normalized`, `type` enum `OEM | ALTERNATE | SUPERSEDED`, `source?` (e.g. "Toyota"); unique(`productId`, `normalized`); trigram index on `normalized`. Normalization keeps only letters and digits, upper-cased.
*Why:* spare parts staff search by OEM number (e.g. 90915-YZZE1), and this table lets one search find every aftermarket equivalent. Searching by part number checks both `mpnNormalized` and this table.

**ProductImage.** `productId`, `storagePath` (unique), `thumbPath` (unique, 320 px thumbnail), `mimeType`, `sizeBytes`, `width?`, `height?`, `altText?`, `sortOrder`, `uploadedById`, `createdAt`. The main image is the one with the lowest `sortOrder`. *(Phase 2 dropped the planned `isPrimary` flag: ordering already defines it, and there is no second source of truth to keep in sync.)* At most 8 per product.

### 3.4 Vehicle compatibility
**VehicleMake.** `name` unique. **VehicleModel.** `makeId`, `name`; unique(`makeId`, `name`).
**VehicleEngine.** `code` (e.g. `1NZ-FE`), `capacityCc?`, `fuelType?` enum `PETROL | DIESEL | HYBRID | ELECTRIC | LPG | OTHER`; unique(`code`). Engines are shared across models: the 1NZ-FE is in the Axio, Vitz and Premio.
**Vehicle** (a concrete variant). `modelId`, `generation?`, `chassisCode?` (e.g. `NZE161`, common in Sri Lanka for Japanese imports), `yearFrom`, `yearTo?` (null = still produced), `engineId?`, `fuelType?`, `transmission?`, `notes?`; CHECK(`yearTo IS NULL OR yearFrom <= yearTo`).
**VehicleMake** and **VehicleModel** also store a `normalizedName` for case-insensitive uniqueness. **VehicleEngine.code** is stored upper-case.

**VehicleCompatibility** (many-to-many). `productId`, `vehicleId`, `position` enum (`ANY`, `FRONT`, `REAR`, `LEFT`, `RIGHT`, `FRONT_LEFT`, `FRONT_RIGHT`, `REAR_LEFT`, `REAR_RIGHT`; default `ANY`), `notes?`, `createdById`; unique(`productId`, `vehicleId`, `position`). *(`ANY` replaces a nullable position, so a plain unique index works.)*

A search such as "Toyota / Axio / 2012 / 1NZ-FE" becomes: join make → model → vehicle `WHERE 2012 BETWEEN yearFrom AND COALESCE(yearTo, 9999)` and engine code → compatibility → product. Indexes: (`modelId`, `yearFrom`, `yearTo`), `engineId`, and `VehicleCompatibility.vehicleId`.

### 3.5 Parties
**Supplier.** `code` (unique, generated `SUP-0001`), `name`, `contactPerson?`, `phone?`, `email?`, `address?`, `paymentTermsDays?`, `notes?`, `isActive`, timestamps.
**Customer.** `code` (unique, generated `CUS-0001`), `name`, `phone?` (indexed, trigram), `email?`, `address?`, `creditLimit?` numeric(14,2) (null = no credit allowed), `creditDays?`, `notes?`, `isActive`, timestamps.
There is **no balance column.** Balances are derived from `CustomerLedgerEntry` (§3.9).
Walk-in sales have `Sale.customerId = NULL`, with an optional `walkInName` / `walkInPhone` on the sale.

### 3.6 Inventory
**InventoryLevel** (the requirement's "Inventory"). `productId`, `locationId`, `quantity` numeric(12,3) **CHECK (quantity >= 0)**, `averageCost` numeric(14,4), `updatedAt`; unique(`productId`, `locationId`).
It is a running total of the ledger, maintained in the same transaction as each ledger row, so reads are O(1).

**StockTransaction** (append-only ledger).

| Column | Notes |
|---|---|
| productId, locationId | |
| type | `OPENING, PURCHASE_RECEIPT, SALE, SALE_RETURN, PURCHASE_RETURN, ADJUSTMENT_IN, ADJUSTMENT_OUT, DAMAGE_OUT, DAMAGE_IN, WRITE_OFF, SALE_VOID, TRANSFER_OUT, TRANSFER_IN` |
| quantityChange | Signed (+ in / − out), never 0 |
| quantityAfter | Level after this movement. Makes the stock card readable and lets audits detect gaps |
| unitCost, totalCost | Cost basis of this movement |
| averageCostAfter | |
| purchaseItemId? / saleItemId? / salesReturnItemId? / purchaseReturnItemId? / stockAdjustmentItemId? | **Explicit FKs** to the source line. CHECK `num_nonnulls(...) = 1` |
| reversalOfId? | Self-FK for void reversals |
| reason?, createdById, createdAt | |

*Decision:* explicit nullable FKs instead of a polymorphic `(referenceType, referenceId)`, because the database can then enforce that the referenced row exists.
Indexes: (`productId`, `createdAt`), (`locationId`, `createdAt`), (`type`, `createdAt`).

**StockAdjustment.** `adjustmentNumber` (unique), `type` enum `OPENING | COUNT_CORRECTION | DAMAGE | MISSING | FOUND | WRITE_OFF`, `locationId` (where stock is counted/added/removed; for DAMAGE, where it leaves), `toLocationId?` (DAMAGE only: the damaged location; CHECK), `reason` (required), `notes?`, `idempotencyKey` (unique), `createdById`, `postedAt`. Append-only. *Built in Phase 3 without `approvedById`: there is no approval step.*
**StockAdjustmentItem.** `adjustmentId`, `productId` (unique per adjustment), `quantityChange` (signed, at `locationId`), `quantityBefore` (what the records said when posted), `countedQuantity?` (stock counts), `unitCost` (the cost it came in at, or the average it left at), `reason?`. Append-only.

*Phase 3 notes:* `StockTransaction.id` is a `bigint` sequence rather than a UUID, because rows written in one transaction share `created_at` and must keep their order; the stock card sorts by id. `InventoryLevel` uses (`productId`, `locationId`) as its primary key. The average cost is kept when quantity reaches 0, and restarts from the next receipt's cost.

**PendingFileCleanup** (Phase 3). `path` (PK), `reason` `UNCONFIRMED_UPLOAD | DELETE_FAILED`, `dueAt`. Storage files that may be unused; the daily clean-up job deletes them once due unless a record uses them (ARCHITECTURE §8).

**Damaged stock** is a **move** from `MAIN` to `DAMAGED` (`DAMAGE_OUT` + `DAMAGE_IN`), so it is excluded from sellable stock while still being tracked and valued. From there it is either returned to the supplier (purchase return from the DAMAGED location) or written off (`WRITE_OFF`, which counts as a loss in reports).

### 3.7 Purchases & supplier side
*As built in Phase 4.* Money is numeric(14,2); unit costs numeric(14,4); quantities numeric(12,3). Dates that are calendar days (invoice date, due date, payment date, opening balance date) are `date` columns.

**Purchase.** `purchaseNumber` (unique), `supplierId`, `branchId`, `locationId` (where stock goes: MAIN), `supplierInvoiceNumber?`, `supplierInvoiceDate?`, `dueDate?`, `status` `DRAFT | RECEIVED | CANCELLED`, `subtotal`, `discountAmount`, `chargesTotal`, `taxAmount`, `grandTotal`, `paidAmount`, `returnedAmount`, `refundedAmount`, `paymentStatus` `UNPAID | PARTIALLY_PAID | PAID`, `notes?`, `idempotencyKey` (unique), `receivedAt?` / `receivedById?`, `cancelledAt?` / `cancelledById?` / `cancelReason?`, `createdById`, timestamps.
The paid / returned / refunded running totals are kept on the purchase (in the same transaction as each payment or return) so lists and the overdue query don't need to sum allocations. CHECKs tie them together: `grand_total = subtotal − discount + charges + tax`, `returned ≤ grand total`, **amount still owed ≥ 0** (no overpayment), money only on received purchases, and `payment_status` must equal the status derived from the amounts (BUSINESS_RULES PUR-07).
Supplier invoice uniqueness (PUR-06) is checked in the service under an advisory lock per (supplier, invoice number), case-insensitively; cancelled purchases are ignored, so it is not a unique index.

**PurchaseItem.** `purchaseId`, `productId` (unique per purchase), `quantity` (> 0), `unitCost`, `discountAmount`, `lineTotal` (CHECK = round(qty × unit cost, 2) − discount), `landedTotal`, `landedUnitCost` (landed total / qty, 4 dp; this is what feeds WAC), `sortOrder`.
**PurchaseCharge.** `purchaseId`, `description` (transport, handling…), `amount` (> 0), `sortOrder`.
Lines and charges cascade from the purchase and can be changed only while it is a draft (trigger).

**SupplierOpeningBalance** *(added in Phase 4)*. `supplierId`, `amount` (> 0), `asOfDate`, `paidAmount` (≤ amount), `notes?`, `createdById`, `voidedAt?` / `voidedById?` / `voidReason?`. At most one active per supplier (service, under the supplier lock).

**SupplierPayment.** `paymentNumber` (unique), `supplierId`, `amount` (> 0), `paymentMethodId`, `paidOn` (date), `reference?`, `notes?`, `status` `POSTED | VOIDED`, `idempotencyKey` (unique, optional: payments made at receipt don't have one), `createdById`, `voidedAt?` / `voidedById?` / `voidReason?`.
**SupplierPaymentAllocation.** `paymentId`, exactly one of `purchaseId?` / `openingBalanceId?` (CHECK), `amount` (> 0). Append-only: a void leaves the allocations in place and reverses the bills' paid amounts. This is the requirement's "PurchasePayment". A payment made while receiving is a SupplierPayment allocated to that purchase.

**PurchaseReturn.** `returnNumber` (unique), `purchaseId`, `supplierId`, `locationId` (MAIN or DAMAGED), `reason`, `notes?`, `totalAmount` = `creditAmount` (taken off what is owed) + `refundAmount` (paid back by the supplier), `refundMethodId?` / `refundReference?` (required when refund > 0; CHECK), `idempotencyKey` (unique), `createdById`, `createdAt`.
**PurchaseReturnItem.** `returnId`, `purchaseItemId` (unique per return), `productId`, `quantity`, `unitCost` (the original landed cost), `lineTotal`.

**SupplierLedgerEntry** (append-only, bigint id). `supplierId`, `type` `OPENING_BALANCE | OPENING_BALANCE_VOID | PURCHASE | PAYMENT | PAYMENT_VOID | RETURN | REFUND`, `amount` (signed: + means the shop owes more; the sign per type is a CHECK), exactly one source FK matching the type (`purchaseId?`, `supplierPaymentId?`, `purchaseReturnId?`, `openingBalanceId?`), `description`, `createdById`, `createdAt`.
Supplier balance = `SUM(amount)`. The reconciliation `findSupplierBalanceMismatches` checks it equals Σ amount still owed on every received purchase and active opening balance.

Lock order in every purchase-side transaction: supplier row (`FOR UPDATE`) → purchase (`FOR UPDATE`) → products (`FOR SHARE`, id order) → inventory levels (product id order).

### 3.8 Sales
*(Phase 5, migration `sales_pos`.)*

**Sale.** `invoiceNumber` (unique, `INV-2026-000001`), `branchId`, `locationId` (the shop floor), `customerId?`, `walkInName?`, `walkInPhone?`, `status` `COMPLETED | VOIDED`, `subtotal` (Σ line gross), `discountAmount` (the bill discount), `discountTotal` (line + bill discounts), `taxTotal`, `grandTotal`, `pricesIncludeTax` (how tax was applied, snapshotted), `costTotal` (COGS snapshot), `paidAmount`, `returnedAmount`, `refundedAmount`, `paymentStatus`, `currency`, `notes?`, `idempotencyKey` (unique), `soldById`, `soldAt`, `voidedAt?`, `voidedById?`, `voidReason?`, `dueDate?` (date, Phase 6: customer sales only, required while something is owed).
CHECKs: amounts ≥ 0; `grandTotal = subtotal − discountTotal (+ taxTotal when prices exclude tax)`; `returned ≤ grand`; no overpayment (`grand − returned − paid + refunded ≥ 0`); `paymentStatus` derived from the amounts while COMPLETED (same rule as purchases); walk-ins (`customerId IS NULL`) must be PAID and only walk-ins have walk-in details; void fields all set exactly when VOIDED; 3-letter currency.
Guard trigger `sale_guard()`: never deleted; VOIDED is final; otherwise only the running amounts (paid / returned / refunded / payment status) may change, or the void fields when voiding.

**SaleItem** (append-only). `saleId`, `productId`, `productName`, `sku` and `unit` (snapshots), `quantity`, `unitPrice` (the product's price at sale time), `grossAmount` (= round(qty × price, 2)), `discountAmount` (the line's own), `billDiscountShare`, `taxRate` (snapshot), `taxAmount`, `lineTotal` (what the customer pays for the line), `unitCost` (WAC at the moment of sale), `lineCost` (= round(qty × unitCost, 2)), `sortOrder`. Unique (`saleId`, `productId`). CHECKs enforce each formula.
Historical prices, rates and costs never change when product prices change later.

**PaymentMethod.** `code` (unique), `name`, `kind` `CASH | CARD | BANK_TRANSFER | CHEQUE | OTHER`, `isActive`, `isSystem`, `sortOrder`. Seeded with Cash, Card and Bank Transfer, and configurable in settings.
**SalePayment** (append-only). Tenders taken at the counter: `saleId`, `paymentMethodId`, `amount` (> 0, the part of the bill it covers), `tenderedAmount?` (cash only), `changeAmount` (CHECK `tendered = amount + change`, or no tender and no change), `reference?`, `receivedById`, `receivedAt`.

**SalesReturn** (append-only). `returnNumber` (`SR-…`), `saleId`, `customerId?`, `reason`, `notes?`, `totalAmount` (value at what the customer paid, tax included), `taxAmount`, `costAmount` (COGS reversed), `creditAmount` (taken off what is still owed on the sale), `refundAmount`, `refundMethodId?` (required exactly when something is refunded), `refundReference?`, `idempotencyKey`, `createdById`, `createdAt`. CHECK `total = credit + refund`.
**SalesReturnItem** (append-only). `returnId`, `saleItemId`, `productId`, `quantity`, `lineTotal`, `taxAmount`, `unitCost` (from the original line, which reverses COGS exactly), `lineCost`, `condition` `SELLABLE | DAMAGED`, `locationId` (shop floor or damaged stock). Unique (`returnId`, `saleItemId`).

Stock: each sale line writes one `SALE` movement (`saleItemId`); a void writes a `SALE_VOID` movement on the same `saleItemId` with `reversalOfId` = the `SALE` movement; a return line writes a `SALE_RETURN` movement (`salesReturnItemId`). A CHECK ties each of these source columns to its movement types.

Lock order in every sale-side transaction: idempotency advisory lock → customer (`FOR UPDATE`, Phase 6: the credit check and the ledger) → sale(s) / opening balance (`FOR UPDATE`, voids, returns and payments) → products (`FOR SHARE`, id order) → inventory levels (`FOR UPDATE`, product id order). Voids and returns read the sale's customer first, then lock in this order.

*Phase 6 dropped the CHECK `refunded ≤ paid`: a cheque bounced after a cash refund leaves refunded > paid, which is correct.*

### 3.9 Customer credit
*(Phase 6, migration `customer_credit`.)*

**CustomerOpeningBalance.** What a customer owed before the system: `customerId`, `amount` (> 0), `asOfDate`, `dueDate` (≥ as of), `paidAmount` (0 ≤ paid ≤ amount), `notes?`, `createdById`, `createdAt`, `voidedAt?`, `voidedById?`, `voidReason?` (all set or none; only while unpaid). Guard trigger: never deleted; only `paidAmount` and the void fields change; voided is final.
**CustomerPayment.** `receiptNumber` (unique, `RCP-…`), `customerId`, `amount` (> 0), `paymentMethodId`, `receivedOn` (date, not in the future), `reference?` (not blank), `notes?`, `status` `POSTED | VOIDED`, `idempotencyKey` (unique), `createdById`, `createdAt`, void fields (all set exactly when VOIDED). Guard trigger: never deleted; only POSTED → VOIDED.
**CustomerPaymentAllocation** (append-only). `paymentId`, exactly one of `saleId? | openingBalanceId?`, `amount` (> 0). Σ allocations = payment amount (service). Oldest first by default (opening balance, then sales by date), or chosen by the user. A voided payment's allocations stay but stop counting: the sale's `paidAmount` / the opening balance's `paidAmount` go back down.
**CustomerLedgerEntry** (append-only, `id` bigint identity). `customerId`, `type` `OPENING_BALANCE | OPENING_BALANCE_VOID | SALE | SALE_PAYMENT | SALE_VOID | SALE_VOID_REFUND | PAYMENT | PAYMENT_VOID | RETURN | REFUND`, `amount` (signed: + means the customer owes more; a CHECK fixes the sign per type), exactly one of `saleId? | customerPaymentId? | salesReturnId? | openingBalanceId?`, `description` (not blank), `createdById`, `createdAt`. Index (`customerId`, `createdAt`).

- **Balance** = `SUM(amount)` per customer. Cheap at single-shop volumes; a cached balance can be added later behind the same function, because the ledger stays the source of truth.
- **Invoice outstanding** = `grandTotal − returnedAmount − paidAmount + refundedAmount` (sale `paidAmount` includes allocated customer payments); opening balance outstanding = `amount − paidAmount`. Their sum equals the ledger balance (reconciliation check in the tests).
- **Account statement** = the ledger rows in a date range, with the balance before the range and a running total (rows ordered by `createdAt, id`).
- **Ageing** = open invoices and opening balances grouped by days past `dueDate` (current, 1–30, 31–60, 61–90, 90+), with the shop's timezone deciding "today".
- The migration backfills SALE / SALE_PAYMENT / SALE_VOID / SALE_VOID_REFUND / RETURN / REFUND rows for Phase 5 customer sales.

### 3.10 System
**SystemSetting.** `key` (unique), `value` jsonb, `updatedById`, `updatedAt`. Each key has a zod schema in code (`shop.profile`, `shop.logo`, `currency`, `timezone`, `invoice.numbering`, `tax.default`, `inventory.defaultReorderLevel`, `sales.maxDiscountPercent`…).
**TaxRate.** `name` (unique), `rate` numeric(5,2) 0–100, `isDefault` (at most one, deferred constraint trigger; the default must be active), `isActive`. `Product.taxRateId?` names a product's own rate; otherwise the default applies, and nothing while the `tax` setting is off. *Added in Phase 5, where tax is first used. It was briefly part of the foundation migration and was then removed by a follow-up migration.*
**DocumentSequence.** `key` (`SALE`, `PURCHASE`, …), `period` (`2026` for yearly reset, `ALL` otherwise), `nextValue`; PK(`key`, `period`). Prefix and padding come from the `numbering` setting when a number is formatted.
**AuditLog** (append-only). `id` bigint identity, `userId?`, `action` (`product.updated`…), `entityType`, `entityId?`, `changes` jsonb (before/after diff), `ipAddress?`, `userAgent?`, `requestId?`, `createdAt`; indexes on (`entityType`, `entityId`), (`userId`, `createdAt`) and `createdAt`.
**RateLimitBucket.** `key`, `windowStart`, `count`; PK(`key`, `windowStart`).

### 3.11 Mapping to the requested entity list
| Requested | In this design |
|---|---|
| User / Role / Permission | UserProfile (+ Supabase `auth.users`), Role, Permission, RolePermission |
| Inventory | InventoryLevel (per product **per location**) + Branch + InventoryLocation |
| VehicleCompatibility | VehicleCompatibility → Vehicle (variant) → VehicleModel → VehicleMake, plus VehicleEngine |
| PurchasePayment | SupplierPayment + SupplierPaymentAllocation |
| ProductReturn / ReturnItem | Split into SalesReturn(+Item) and PurchaseReturn(+Item), so that each return line has a real FK to the original sale or purchase line |
| Added | ProductPartNumber, PurchaseCharge, PaymentMethod, TaxRate, DocumentSequence, CustomerLedgerEntry, SupplierLedgerEntry, CustomerPaymentAllocation, StockAdjustmentItem, RateLimitBucket |

## 4. Integrity enforced by the database (not just code)

1. `inventory_level.quantity >= 0`. Negative stock is impossible even if a service has a bug.
2. Unique SKU, barcode, every document number, every `idempotencyKey`, and (supplier, supplier invoice number).
3. Trigger `forbid_update_delete()` on `stock_transaction`, `stock_adjustment`, `stock_adjustment_item`, `customer_ledger_entry`, `supplier_ledger_entry` and `audit_log` (UPDATE, DELETE and TRUNCATE). Corrections are always new reversal rows. *(audit_log: Phase 1; stock tables: Phase 3; `supplier_ledger_entry`, `supplier_payment_allocation`, `purchase_return`, `purchase_return_item`: Phase 4; `customer_ledger_entry`, `customer_payment_allocation`: Phase 6.)*
3b. Guard triggers on documents that change state *(Phase 4)*: `purchase` (never deleted; cancelled is final; once received only the paid / returned / refunded amounts and payment status may change), `purchase_item` and `purchase_charge` (draft only), `supplier_payment` (only POSTED → VOIDED), `supplier_opening_balance` (only its paid amount and void fields).
3c. *(Phase 5)* `sale_guard()` on `sale` (see 3.8); append-only and no-truncate on `sale_item`, `sale_payment`, `sales_return`, `sales_return_item`; no-truncate on `sale`. Formula CHECKs on sale lines and totals, and on tax rates.
4a. "At most one default" rules (default branch, default location per branch) use deferred constraint triggers (`enforce_single_default()`) instead of partial unique indexes, because Prisma's index diffing would try to drop indexes it doesn't model.
4. CHECK constraints: amounts ≥ 0 on document lines, `quantity > 0` on lines, `quantityChange <> 0`, exactly one source FK per stock transaction, walk-in sales must be fully paid.
5. FKs use `ON DELETE RESTRICT` throughout. Only owned child rows of *draft* purchases cascade.
6. A reconciliation query (run in the integration tests, and available as an admin health check): `InventoryLevel.quantity = SUM(StockTransaction.quantityChange)` for every (product, location).

## 5. Index plan (initial)

- Product: `sku` unique; trigram GIN on `name`, `sku`, `mpnNormalized`; btree on `categoryId`, `brandId`, `status`.
- ProductPartNumber: `normalized` (btree + trigram).
- Customer: trigram on `name` and `phone`. Supplier: trigram on `name`.
- Sale: (`soldAt`), (`customerId`, `soldAt`), (`soldById`, `soldAt`), (`status`, `soldAt`). SaleItem: (`productId`), (`saleId`).
- Purchase: (`supplierId`, `createdAt`), (`status`, `receivedAt`). PurchaseItem: (`productId`).
- Ledgers: (`customerId`, `createdAt`), (`supplierId`, `createdAt`). StockTransaction: see §3.6.

- Payments: SalePayment (`paymentMethodId`, `receivedAt`); CustomerPayment (`receivedOn`) and SupplierPayment (`paidOn`) for reports by business date *(added in Phase 8)*.

**Phase 8 review.** Checked with `EXPLAIN ANALYZE` and `pg_stat_statements` at 20k products and
200k sale lines (method and timings: OPERATIONS.md §6). Every hot query had a usable index except
payments by business date (added above). Not added on purpose: indexes on audit-style foreign keys
(`createdById`, `voidedById`, `receivedById`) and on `sale.locationId`. No query filters by them, and
they only matter when deleting a user or location, which the app never does (users are
deactivated). The full-period reports (stock movement opening balances, a year of sales by
product) read every row in range by design and stay under 0.4 s at that volume.

## 6. Concurrency: how two cashiers can't sell the last unit twice

Inside the sale transaction, for each line (lines sorted by `productId` so lock order is consistent and deadlocks are avoided):

```sql
UPDATE inventory_level
   SET quantity = quantity - $qty, updated_at = now()
 WHERE product_id = $product AND location_id = $location
   AND quantity >= $qty
RETURNING quantity, average_cost;
```

- The `UPDATE` takes a **row lock**. A second transaction touching the same row waits until the first commits.
- Under READ COMMITTED, Postgres **re-checks the `WHERE` against the committed row** once the wait ends. If the first sale took the last unit, `quantity >= $qty` is now false, zero rows come back, and the service throws `InsufficientStock` and rolls back the second sale entirely.
- No "read stock, then write" gap exists, so no SERIALIZABLE retries are needed. The `CHECK (quantity >= 0)` is the final safety net.
- The integration test fires N parallel sales at a product with stock < N and asserts that exactly `stock` of them succeed and that the ledger reconciles.

Document numbers use the same technique: `UPDATE document_sequence SET next_value = next_value + 1 … RETURNING`. Inside the transaction this gives no gaps when a sale fails.

## 7. Costing: weighted average cost (WAC)

The cost is kept per (product, location) on `InventoryLevel.averageCost`.

**On receipt** (purchase received, opening stock, found stock, sellable customer return):
```
newAvg = (oldQty × oldAvg + inQty × inUnitCost) / (oldQty + inQty)
```
This is done in a single SQL `UPDATE … SET average_cost = …, quantity = quantity + $q`.

- Purchases use `landedUnitCost`: the line cost after line discount, plus the line's share of invoice charges and invoice discount, allocated **by line value**.
- Sellable customer returns come back at the **original `SaleItem.unitCost`**, which keeps COGS reversal exact.

**On issue** (sale, damage move, purchase return, write-off), the average is unchanged and the cost leaves at the current average. For a sale, that cost is snapshotted to `SaleItem.unitCost`.
Purchase returns leave at the original `landedUnitCost`, and the average is recalculated for the remaining stock. *(Phase 4: `applyMovement(..., { exitAtCost: true })`: `newAvg = (qty × avg − outQty × landedUnitCost) / (qty − outQty)`, rounded to 4 dp and never below 0; when the quantity reaches 0 the average is kept.)*

**Reports:**
- COGS = Σ `SaleItem.lineCost` − Σ `SalesReturnItem.quantity × unitCost`
- Gross profit = net revenue − COGS
- Stock valuation = Σ `quantity × averageCost`

The current `Product.purchasePrice` is never used for profit.
