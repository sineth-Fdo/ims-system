# Implementation Plan

Each phase ends with these checks passing: `tsc --noEmit`, `eslint`, `vitest run` (unit and integration) and `next build`. The docs are updated, and a summary of what was built and why is given before the next phase starts. Migrations are additive and committed with the phase.

## Phase 0: Analysis & architecture ✅ (this phase)
The five documents in `docs/`. No code changes.

## Phase 1: Foundation ✅ (completed 2026-12-04)

**Delivered**
- `src/` layout and pinned dependencies (Prisma 7.10.1, @supabase/ssr 0.12.7, zod 4, shadcn/ui with the Radix base, Vitest 5). Local Supabase runs via the CLI.
- 3 migrations:
  - identity, organization, configuration, sequence, audit and rate-limit tables
  - the append-only audit trigger, CHECKs, single-default triggers, RLS on every table, and privileges revoked from `anon`/`authenticated`
- Idempotent seed: 30 permissions, 4 roles with defaults, the default branch and its locations (MAIN, DAMAGED), payment methods, and the first owner.
- Auth: `proxy.ts` session refresh, the `getCurrentUser()` DAL (verified JWT, active profile, fresh permissions), server login/logout with rate limits and audit, and a cross-device password reset.
- `withApi`/`withPublicApi`: auth, permission, CSRF origin check, zod, uniform errors, Decimal-safe JSON.
- Users (create/edit/role/activate/deactivate/set password, last-owner protection, no self-escalation), Roles & permissions editor, Settings (shop, currency/time, numbering, sales and inventory rules, payment methods), My profile, Audit log viewer.
- Shared UI: sidebar shell, breadcrumbs, URL-driven search, filters and pagination, form fields, confirm dialog, empty/loading/error/access-denied states, toasts.
- Tests: 53 unit + 24 integration (real Postgres). End-to-end checks against the real Supabase Auth: login, 401/403, CSRF, deactivation of a live session, reset email via Mailpit.

**Changes from the original plan**
- `TaxRate` and the tax settings UI move to Phase 5, where tax is used. (An empty table was created and dropped by a follow-up migration rather than resetting the database.)
- The shop logo upload moves to Phase 2 with the Storage/bucket setup.
- The audit log viewer and the route-guard test were pulled forward from Phase 8.
- The password reset uses a token-hash link instead of PKCE (see ARCHITECTURE §6).
- Audit logging has an on/off switch (`AUDIT_LOG_ENABLED`). It is off in the development `.env` to save space, and on by default everywhere else.

**Original Phase 1 scope**
- Move `app/` to `src/app/` and update the `@/*` alias. Add `.env.example`.
- Dependencies (pinned): `prisma@7.10.x`, `@prisma/client`, `@prisma/adapter-pg`, `pg`, `@supabase/ssr`, `@supabase/supabase-js`, `zod`, `react-hook-form`, `@hookform/resolvers`, shadcn/ui set, `lucide-react`, `sonner`, `server-only`; dev: `vitest`, `supabase` CLI, `tsx`.
- Local Supabase stack (`supabase init/start`, Docker) for development and tests.
- `prisma.config.ts`, plus a first migration with the identity tables (UserProfile, Role, Permission, RolePermission), SystemSetting, AuditLog, DocumentSequence, RateLimitBucket, Branch, InventoryLocation and PaymentMethod. Also: `pg_trgm`, the RLS deny-all, and append-only triggers.
- Seed script for roles, permissions, default branch and locations, payment methods, default settings and the first owner account (from env vars).
- `src/proxy.ts` (session refresh + redirect), the `getCurrentUser()` DAL, `requirePermission()` and the `withApi()` route wrapper with zod and error mapping.
- `AppError` hierarchy, `money.ts`, `dates.ts` and the audit log service.
- Login, logout and reset-password pages. The dashboard shell has a sidebar (permission-aware), header, breadcrumbs and user menu.
- Shared UI: page header, data table (server pagination, search, filters), form fields, confirm dialog, empty, loading and error states, toasts.
- Users module: list, create employee (Supabase Admin API), change role, activate/deactivate, set password.
- Settings module: shop profile, currency, invoice prefixes, default reorder level, discount limit, payment methods. Logo upload can wait until the storage work in Phase 2.

**Tests:** permission resolution, `withApi` (401/403/422 paths), inactive user rejection, last-owner protection, money rounding.
**Exit:** the owner can log in, create a cashier, and the cashier is blocked from `/users` and from `/api/users` (403).

## Phase 2: Master data ✅ (completed 2026-12-08)

**Delivered**
- Migration `master_data`: 12 tables, 5 enums, `pg_trgm` (in the `extensions` schema) with trigram indexes on product name/SKU/part numbers and supplier/customer names, CHECKs (non-negative prices and limits, upper-case SKU and engine codes, valid year ranges, a category can't be its own parent), and RLS on every new table.
- Storage: one public-read bucket with no write policies (`public-images`, created by the seed), browser-side resize to WebP with thumbnails, signed upload URLs, server-checked confirm. Shop logo upload in Settings, shown in the sidebar.
- Categories (2 levels) and brands, with delete only when unused.
- Products: create/edit/archive/restore, generated or typed SKU, word-by-word search across name, SKU, brand and every part number, category/brand/status filters, sorting, pagination. Same part number on the same brand is blocked; on another brand it needs confirmation. Purchase price hidden from (and not editable by) users without `products.view_cost`.
- Cross-reference part numbers (OEM / alternate / superseded), up to 8 images per product with ordering and main image, and a "fits vehicles" editor.
- Vehicles: makes (11 common makes seeded), models, shared engines, variants with years / chassis code / engine / fuel / transmission. "Find parts by vehicle" by make, model, year, engine or exact version.
- Suppliers and customers: generated codes, search, detail pages, phone numbers stored without spaces or dashes, warning when two customers share a phone number.
- Tests: 99 unit + 53 integration. End-to-end against local Supabase: 60 API/page checks, plus a real headless-Chrome upload (a 9.9 MB PNG was stored as a 121 KB WebP).

**Changes from the original plan**
- Bucket named `public-images` (product images and the logo), not `product-images`.
- No `isPrimary` column: the first image is the main one. Thumbnails are stored next to each image.
- Fitment `position` is a non-null enum with `ANY`, and brand/make/model names use stored normalized columns, so every uniqueness rule is a plain index Prisma can manage.
- Upload URLs live under the product (`/api/products/{id}/images/upload-url`) rather than a generic `/api/uploads` route.
- Customer and supplier history tabs are not shown until the phases that fill them (4 and 6).
- By default only the owner and manager see purchase prices. The stock manager role does not have `products.view_cost`; the owner can grant it under Roles & permissions.

**Original Phase 2 scope**
- `pg_trgm` extension + trigram indexes; Supabase Storage bucket and policies; shop logo upload.
- Categories (2-level tree), brands.
- Products: CRUD, archive, search (name/SKU/part number, trigram), filters, sort and pagination, duplicate SKU/MPN handling, alternate/OEM part numbers.
- Product images via Supabase Storage (bucket, policies, signed upload, confirm, reorder, primary image).
- Vehicles: makes, models, engines, variants; compatibility editor on the product page; "find parts for vehicle" search.
- Suppliers and customers: CRUD, search, detail pages. History tabs are filled in by later phases.
- **Tests:** product validation, SKU uniqueness, MPN normalization/duplicates, compatibility year-range search.

## Phase 3: Inventory foundation ✅ (completed 2026-12-08)

**Delivered**
- Migration `inventory_foundation`: `inventory_level` (CHECK quantity ≥ 0), `stock_transaction` (append-only ledger, bigint id so rows keep their order), `stock_adjustment` + `stock_adjustment_item` (both append-only), `pending_file_cleanup`, with CHECKs (non-zero changes, non-negative costs, exactly one source per ledger row, DAMAGE needs a target location) and RLS.
- `repositories/inventory.repository.ts`: `applyMovement()` is the only code that changes stock. One atomic SQL statement updates the level (weighted average cost on the way in; `WHERE quantity >= q` on the way out) and one ledger row is written. Also the reconciliation query.
- Adjustments, posted at once with an ADJ number: opening stock, stock count (enter what is on the shelf; only differences are posted), damaged (a move to the damaged location at the same cost), missing, found, write-off (from damaged stock). Each needs a reason. A repeated submit returns the first result (idempotency key + an advisory lock).
- Opening stock: per product (from the product page) and in bulk (a grid of every product with no stock history, 50 per page). Allowed once per product, before any other movement.
- Pages: stock levels (sellable and damaged quantity, reorder level, status, average cost and value for cost-permitted users; filters for low, out of stock and damaged), adjustments list and detail, new adjustment form with product search, stock movements (the whole ledger, or one product's stock card), product page "Stock" tab, "In stock" in the products list and in find-parts, dashboard cards, Inventory menu, and a "Stock check" button that runs the reconciliation.
- Hardening done in this phase:
  - Database errors: unreachable / pool full → `503` with `Retry-After`; deadlock → `409 WRITE_CONFLICT`; the negative-stock CHECK → `422 INSUFFICIENT_STOCK`. Read queries retry twice automatically; whole adjustment transactions retry on deadlocks. Pool size defaults to 2 on Vercel, a 10 s connection wait limit, and a start-up warning if production isn't using the transaction pooler.
  - Every Supabase call (auth, storage) has a timeout (10–15 s).
  - Image uploads: the server reads the first bytes of each stored file and rejects anything that isn't really WebP/JPEG; upload URLs are rate-limited (60 per user per 10 minutes); adjustments too (60 per 5 minutes).
  - Clean-up job for unused image files (moved here from Phase 8): `GET /api/cron/file-cleanup`, daily via `vercel.json`, protected by `CRON_SECRET`.
  - A product that still has stock can't be archived.
- Tests: 115 unit + 84 integration = 199 (including 12 parallel requests for 5 units → exactly 5 succeed, reconciliation after every scenario, append-only triggers, idempotent double submit). End-to-end against local Supabase: 36 API/page checks (including the content check against real Storage) and a headless-Chrome run of the adjustment, opening-stock and stock screens.

**Changes from the original plan**
- CSV import of products and opening stock (Q7) is **not built**, at your request. The bulk opening-stock grid covers manual entry; CSV can be added later.
- No `approvedById` on adjustments: there is no approval step (users with `inventory.adjust` post directly).
- Added `toLocationId`, `idempotencyKey` on adjustments and `quantityBefore` / `countedQuantity` on their lines, so a count shows what the system expected and what was counted.
- Stock counts and "missing" apply to the sellable location; damaged stock is corrected with a write-off. There is no "move back from damaged" type yet.
- Who may enter costs: only users with `products.view_cost`. For others (the stock manager by default), stock comes in at the current average cost, else the product's purchase price.

**Original Phase 3 scope**
- InventoryLevel, StockTransaction and StockAdjustment(+Item) migrations.
- `inventory.repository.ts`: atomic increase (with WAC), atomic decrease, move between locations, reconciliation query.
- Opening stock entry (per product and bulk), adjustments (count correction, missing, found, damage move, write-off).
- Stock levels page, product stock card (ledger with running quantity), low and out-of-stock lists.
- **Tests:** WAC math, negative stock prevention, **concurrent decrement test** (N parallel requests), ledger = level reconciliation, append-only trigger.

## Phase 4: Purchases ✅ (completed 2026-12-08)

**Delivered**
- Migration `purchases`: `purchase`, `purchase_item`, `purchase_charge`, `supplier_opening_balance`, `supplier_payment`, `supplier_payment_allocation`, `purchase_return`, `purchase_return_item`, `supplier_ledger_entry` (bigint id), and two new source columns on `stock_transaction` (`purchase_item_id`, `purchase_return_item_id`; still exactly one source per row). Hand-written SQL in the migration:
  - CHECKs on every amount, the grand-total formula, the line-total formula, `returned ≤ grand total`, **no overpayment** (amount still owed ≥ 0) and a **payment status that must match the amounts** (PUR-07), so code that skips the service still can't corrupt a bill.
  - Guard triggers: purchases are never deleted; a cancelled purchase can't change; a received purchase can change only its paid / returned / refunded amounts and payment status; draft lines and charges can change only while the purchase is a draft. Payments change only POSTED → VOIDED; opening balances only their paid amount and void fields.
  - Append-only (no UPDATE / DELETE / TRUNCATE) on the supplier ledger, payment allocations, purchase returns and their lines. RLS on every new table.
- Services:
  - Purchases: create / edit / cancel drafts; **receive** in one transaction (locks the supplier, then the purchase, then the products in id order; stock in at landed cost via `applyMovement`; product purchase price updated; due date set; `PURCHASE` ledger entry; optional payment at receipt). A second or parallel receive returns the first result.
  - Totals and landed cost (`lib/purchases/totals.ts`, shared by the form preview and the server): charges, tax and the bill discount are shared by line value in whole cents, so the landed totals add up to the grand total exactly.
  - Supplier payments: oldest bills first (opening balance, then purchases by date received) or split by hand; overpayment rejected; void by reversal (`PAYMENT_VOID` entry, bills owed again).
  - Opening balance per supplier: entered once, paid like a bill, voidable only while nothing has been paid against it.
  - Purchase returns from the shop floor or from damaged stock, at the original landed cost; the average of the remaining stock is recalculated (`exitAtCost`). The value first reduces what is still owed on that purchase; any rest must be refunded by the supplier (method required).
  - Supplier account: balance, overdue, statement with running balance, payables list and dashboard summary. A reconciliation (`findSupplierBalanceMismatches`) checks the ledger balance = Σ amounts still owed on each bill.
- Pages: Purchasing menu with purchases (list with status, payment and overdue filters; new/edit form with product search, charges and a live total; detail with receive, cancel, record payment, return and print), supplier payments (list, new with bill selection, detail with void), returns to suppliers (form per purchase, list, detail), owed to suppliers (by supplier, most overdue first), printable purchase order / goods received note, supplier page tabs (account summary, opening balance, statement, purchases), dashboard "Owed to suppliers" and "Overdue to suppliers" cards, and purchase/return document links in the stock movements list.
- 16 API route files, all behind `withApi` with a permission.
- Tests: 171 unit + 98 integration = 269. New: landed-cost and cent allocation, payment status, date-only handling, validation; integration covering drafts, idempotent create, invoice uniqueness, receive (stock, WAC, ledger, due date), 3 parallel receives → one, payment at receipt, oldest-first and manual allocation, overpayment, void, opening balance, returns (limits, re-averaging, exact credit on a full return despite rounding, refund needed when already paid, from damaged stock), permissions, DB guard triggers, and stock + supplier reconciliation after every scenario.

**Changes from the original plan**
- Added **supplier opening balances**, so balances owed from before the system can be entered and paid.
- **Tax on a purchase is added into the landed cost** (the shop isn't VAT-registered, Q2), like transport.
- One purchase is one delivery: no partial receiving.
- A return's value beyond what is still owed on that purchase must be refunded; the system doesn't hold a floating supplier credit.
- The supplier-invoice uniqueness is checked in the service (case-insensitive, under a lock); cancelled drafts don't count. It is not a DB unique index, because cancelled purchases keep their invoice number.
- The product's "purchase price" becomes the landed unit cost of the last received purchase.
- `branchId` is kept on purchases (multi-branch ready), always the main branch for now.
- Purchase prices and supplier balances are visible to anyone with `purchases.view` (the stock manager by default), even without `products.view_cost`: they enter those prices from the supplier's invoice.

**Original Phase 4 scope**
- Purchase draft create/edit, receive (atomic), cancel draft, supplier invoice uniqueness, landed cost allocation.
- Supplier payments with allocations, supplier ledger, outstanding payables, supplier purchase history.
- Purchase returns (from MAIN or DAMAGED).
- Printable purchase document / GRN.
- **Tests:** totals and landed cost, receiving updates stock and WAC, double-receive is impossible, payment status transitions, overpayment rejection, return quantity limits.

## Phase 5: Sales & POS ✅ (completed 2026-12-08)

**Delivered**
- Migration `sales_pos`: `tax_rate`, `sale`, `sale_item`, `sale_payment`, `sales_return`, `sales_return_item`, `product.tax_rate_id`, and two source columns on `stock_transaction` (`sale_item_id`, `sales_return_item_id`) plus `reversal_of_id` for voids; still exactly one source per row, and a CHECK ties each source to its movement types. Hand-written SQL: formula CHECKs on every sale line and total (gross, discounts, tax inclusive/exclusive, line cost, grand total), no overpayment, payment status derived from the amounts, walk-ins paid in full, cash change (`tendered = amount + change`), return totals (`total = credit + refund`, refund ⇔ method); `sale_guard()` (never deleted, voided is final, only running amounts or the void fields change); append-only + no-truncate on lines, payments, returns; one default tax rate (deferred trigger); RLS.
- Services:
  - **Sale completion** (`sale.service.ts`) in one transaction: idempotency (advisory lock + unique key, replay returns the first sale), products share-locked in id order, server prices and tax rates (no price field in the request), `expectedTotal` guard (`PRICES_CHANGED`), discount limit per line incl. its share of the bill discount (override audited), payments must equal the bill (cash may tender more; change recorded), **all** shortages reported at once, cost snapshot from the locked average, invoice number, stock out in product order, audit (`sale.completed`, below-cost lines flagged).
  - **Void** (same day only, no returns, `sales.void` + reason): `SALE_VOID` stock back at the exact cost, linked to the `SALE` movement.
  - **Customer returns** (`sales-return.service.ts`): value = what the customer paid per unit (exact remainder on the last units), sellable → shop floor, damaged → damaged stock, both at the sale's cost (exact COGS reversal); refund with method; return window setting (managers may exceed it, audited).
  - **Tax** (`tax-rate.service.ts`): rates CRUD (single default, default must be active), per-product rate, inclusive or exclusive prices, off by default.
  - Till search: name, SKU, brand, part numbers **and vehicles** (make / model / chassis / engine code, a year within the fitment range); exact SKU / barcode / part-number match first (a scan adds at once), then in-stock products.
  - Sales list with date range and totals, sale detail (costs and profit only with `products.view_cost`), today's takings and gross profit (`reports.financial`).
- Pages: **POS** (`/pos`, keyboard-first: F2 search, F4 customer, F8 cash, F9 complete; line and bill discounts as amount or %, customer search / quick add / walk-in name and phone, split payments, quick-tender buttons and change, cart kept in the browser and re-priced when restored, success dialog with receipt / A4 invoice), sales history, sale detail (print, void, return), return form, customer returns list and detail, **80 mm receipt**, **A4 (tax) invoice** with a VOID watermark, return receipt / credit note, Settings → Tax (tax switch, prices include tax, registration number, rates), return period in Sales settings, product tax rate field, dashboard "Sales today" and "Gross profit today", recent sales on the customer page, sale and return links in stock movements.
- 8 API route files, all behind `withApi` with a permission.
- Tests: 196 unit + 121 integration = 317. New: totals (rounding, cent-exact bill discount, inclusive/exclusive tax), discount limit (slack, bill share), return values (exact remainder, never more than left), validation; integration covering server pricing and the cost snapshot, `PRICES_CHANGED`, discount limit vs override, below-cost audit, all-shortages rollback, unsellable / unpriced / fractional products, payments and change, walk-ins vs customers, idempotency (parallel), **last unit sold once by two tills**, cost hiding and permissions, vehicle/part-number search, void reversal (re-averaging, reversal link, takings) and the same-day rule, partial returns refunding exactly, sellable vs damaged returns at the sale's cost, refund method, return window, tax on/off/inclusive/exclusive with rate snapshots, single default rate, DB guards, and ledger reconciliation.

**Changes from the original plan**
- **All Phase 5 sales are paid in full**; credit sales (and the customer ledger) come with Phase 6. Account credit on returns is therefore always 0 for now. *(Done in Phase 6.)*
- The client can't send a price at all; instead it sends the total it showed, and the sale is refused if prices changed meanwhile.
- **Void only on the day of the sale**; later corrections are returns (closed days' takings never change).
- Return period setting (default no limit), with a manager override.
- Products without a selling price can't be sold.
- Tax rates per product, prices inclusive or exclusive of tax (setting), registration number on tax invoices.

## Phase 6: Customer credit ✅ (completed 2026-12-08)

**Delivered**
- Migration `customer_credit`: `sale.due_date`; `customer_opening_balance`, `customer_payment`, `customer_payment_allocation` (to a sale **or** an opening balance) and `customer_ledger_entry` (signed amounts, exactly one source). Hand-written SQL: sign CHECK per ledger type, one-source CHECK, due date only for customer sales and required while something is owed, opening balance / payment amount and void-field CHECKs, guard triggers (`customer_payment` only POSTED → VOIDED; opening balance only its paid amount and void fields), append-only + no-truncate on the ledger and allocations, RLS. **Backfill**: ledger rows for every Phase 5 customer sale, void and return, so existing balances reconcile from day one.
- Services:
  - **Credit sales** (`sale.service.ts`): the till asks for credit explicitly (`onAccount`); the customer row is locked first so two tills can't both use the last of a limit; limit, no-credit-account and overdue (credit hold) checks; manager override with a reason, audited; due date = shop-local today + customer credit days (or the default). Every registered-customer sale posts SALE and SALE_PAYMENT ledger rows; voids post the mirror rows and are refused while customer payments are allocated to the sale.
  - **Returns** reduce what is still owed on the sale first, then refund (RETURN / REFUND ledger rows).
  - **Customer payments** (`customer-payment.service.ts`): oldest-invoice-first or manual allocation (opening balance before sales), idempotent, rate-limited, `RCP-…` receipt numbers, no overpayment, no future dates; void reverses the allocations and the ledger (bounced cheque).
  - **Opening balances** (`credit.adjust`): what a customer owed before the system, with its own due date; paid like an invoice; voidable while unpaid.
  - **Account** (`customer-account.service.ts`): balance, available credit, overdue amount and oldest overdue date, credit hold, open invoices; **statement** for any date range with opening balance and running balance (max 1,000 rows, then a "narrow the dates" note); **receivables ageing** (current, 1–30, 31–60, 61–90, 90+ days overdue) with totals.
- Pages: POS "Put the rest on the account" with live balance, available credit, due date, override reason and the problems explained; success dialog shows the amount on account and due date; receipts and A4 invoices show ON ACCOUNT, the due date, later payments, the balance due and a signature line. **Customer payments** list / new (customer picker, invoice table with an oldest-first preview or a manual split) / detail with void; **80 mm payment receipt** with the new balance; **Owed by customers** (ageing); customer page with summary cards and tabs (account statement with opening balance, open invoices, sales, payments); **printable A4 statement**; "Owes" column on customers; payment filter (unpaid / part paid / overdue) and "owed" on the sales list; payments received on the sale detail; dashboard "Owed by customers" and "Overdue from customers"; Sales setting "Block credit while invoices are overdue".
- 9 API route files, all behind `withApi` with a permission (`customers.view`, `customer_payments.manage`, `customer_payments.void`, `credit.adjust`).
- Tests: 358 in total (24 files). New: credit rules, due dates, ageing buckets and oldest-first allocation (unit); credit sale within / over the limit / no credit account / overdue hold / override with reason, **two tills racing the last of a limit**, walk-ins can't buy on credit, partial and full payments, manual allocation, overpayment and future dates refused, **parallel payments**, idempotent replay, payment void (bounced cheque after a cash refund), sale void blocked by payments, return credit vs refund, opening balance (paid, voided, voiding refused once paid), statement opening and running balances, ageing report, DB guards and ledger reconciliation (integration).

**Changes from the original plan**
- **No floating account credit**: a payment can't be more than is owed (as for suppliers, RET-06). Change is given back instead, so the balance never goes below 0.
- Credit is never assumed: an unpaid remainder only goes on the account when the cashier ticks it, so a forgotten payment can't silently become credit.
- A **credit hold** while invoices are overdue (setting, default on); a manager may override it with a reason.
- **Opening balances** (with their own due date) replace general manual adjustments. Write-offs and other adjustments are deferred to a later phase.
- The CHECK `refunded ≤ paid` on sales was dropped: a cheque bounced after a cash refund legitimately leaves refunded > paid.
- Ledger types are explicit pairs (SALE / SALE_VOID, PAYMENT / PAYMENT_VOID, SALE_PAYMENT / SALE_VOID_REFUND, OPENING_BALANCE / OPENING_BALANCE_VOID, RETURN, REFUND) instead of a generic REVERSAL, so a statement line always says what happened.

## Phase 7: Dashboard & reports ✅ (completed 2026-12-09)

**Delivered**
- No migration: every report reads the existing tables and ledgers.
- **One report definition** (`src/lib/reports/catalog.ts`) feeds the reports hub, the report pages, the printed pages and the Excel export, so a report's title, filters and permissions can't drift apart. Every report builds one `ReportDocument` (stats, chart, table, totals, notes) on the server; the screen, print and Excel show exactly that document.
- **Sales reports**: summary by day / ISO week / month with the previous-period comparison and a net-sales chart; by product, category, brand, customer (walk-ins together; what each customer owes now), staff member (returns counted against the original seller) and payment method (till + customer payments − refunds).
- **Purchase reports**: summary (received, returned to suppliers, paid, owed now), by supplier (bought, returned, paid, owed from the supplier ledger), by product (quantity and landed cost incl. the purchase-tax share, average landed cost).
- **Stock reports**: valuation today or **on any past date** (rebuilt from the append-only stock ledger), movement per product and location (opening, purchased, sold, customer returns, supplier returns, adjusted, moved, closing), damaged stock, slow-moving stock (30–365 days without a sale).
- **Financial reports** (`reports.financial`): profit (revenue, COGS, gross profit, margin, stock losses and gains), money in and out by payment method, balances (stock at cost, receivables and payables aged and **checked against their ledgers**, with the difference shown).
- **Periods**: presets (today … last year) and custom dates, both inclusive, in the shop timezone; longer than 5 years is shortened (with a note); a grouping that would draw more than 400 bars is coarsened.
- **Excel export** (`/api/reports/[group]/export`): a real .xlsx with numbers as numbers (money `#,##0.00`, percentages, dates), title block, summary, frozen filterable header repeated on every printed page, totals row and notes. Sorted as on screen. Rate-limited (30 per 5 minutes per user) and audited (`report.exported`). Text is always written as text, never as a formula (CSV/formula injection).
- **Print / PDF**: A4 landscape print pages (shop, title, period, who printed it, stats, full table up to 2,000 rows, notes).
- **Dashboard**: net sales of the last 30 days (chart with a table view), this month against the same days of last month, gross profit and margin this month (`reports.financial` only), top 5 products this month, money taken today by payment method, and a link to the reports. The dashboard calls the same queries as the reports, so they always agree.
- **Loading states (whole app)**: a thin animated progress bar at the top during page changes (only after 120 ms, so fast pages don't flicker); shimmering skeletons shaped like each kind of page (lists, record pages, forms, the till, dashboard, reports hub, report) via `loading.tsx`; the dashboard figures and the report figures stream in behind their own skeletons (a report shows its skeleton again whenever filters, sort or page change, never old figures under new filters); spinners on links while their page loads (sidebar, report tabs, sort headers, pagination); "Exporting…" on the Excel button, with errors (rate limit, expired session) shown as a message instead of a broken download. Reduced-motion users get still skeletons.
- Charts: accessible SVG column chart (keyboard and pointer tooltip, screen-reader summary, light and dark colours checked for contrast) and ranked bars; each has a table twin.
- Tests: 403 in total (26 files). New: periods, presets, buckets, timezone bounds (incl. a DST day), sorting, totals, catalog access, the .xlsx package (unzipped and checked) and export layout (unit); **profit with returns and a changing average cost** (worked example), timezone day boundaries, **report totals = the sales, payment and ledger tables**, stock rebuilt from the ledger = today's levels, movement closing = levels, balances = ledgers, slow-moving, every report builds for the owner, access and cost stripping, dashboard = reports (integration).

**Changes from the original plan**
- Excel files are written with **exceljs** (`src/lib/xlsx.ts`, loaded as a server external package). Reports describe the sheet as plain typed rows (`reportToXlsx`); only `src/lib/xlsx.ts` talks to exceljs. Only writing is used: exceljs's reading code (and its `unzipper` advisory) never sees user uploads.
- Charts are hand-written SVG (no chart library), so they follow the app's theme and accessibility rules and add no client bundle weight.
- **Access** is two-part (RPT-07): a report needs `reports.operational` (or `reports.financial`) **and** the view permission of the module its figures come from; cost and profit columns inside operational reports are removed on the server without `reports.financial`.
- **No net profit**: the system records no expenses yet, so the profit report stops at gross profit and shows stock losses separately (RPT-04).
- Server-side PDF generation is not included: the print pages are saved as PDF from the browser.

## Phase 8: Hardening & production readiness ✅ (completed 2026-12-09)

**Delivered**
- **Permission audit**, in two tests that fail the build when a route is added carelessly:
  - static (`route-guards.test.ts`): every handler uses `withApi`/`withPublicApi`/`withCronApi`, and every authenticated handler names a permission unless it is on a short exception list that says why (own profile, own password, active payment methods and tax rates for the POS, report export whose service checks the report's permission); stale exceptions fail too.
  - runtime (`route-auth.test.ts`): all 85 authenticated and cron API route modules are loaded and every method is called as a signed-out visitor; each answers 401 before any database or rate-limit work (cron jobs: 401 without the secret).
- **Audit logging back on**: `.env.example` now has `AUDIT_LOG_ENABLED="true"`; production leaves it unset or `"true"` (USR-05). New integration tests sign in through the real service (Supabase faked) with the variable **unset** and find the `auth.login` row with the request id, IP and user agent; plus failed sign-in, blocked (deactivated) user, the per-email limit and the development switch.
- **Rate limits** (USR-06): own password change (5 / 15 min), user updates, (de)activation and role permission changes (with the existing user-admin limit), and a **per-user backstop on every state-changing API request** in `withApi` (600 / 5 min). Limits run only after authentication and the permission check.
- **Security headers** (`src/lib/security-headers.ts`): a Content-Security-Policy (self + the Supabase project only; no plugins, frames, foreign form posts or framing; `upgrade-insecure-requests` on Vercel; dev-only `unsafe-eval` and websocket), HSTS, `X-Frame-Options`, nosniff, referrer policy, Permissions-Policy, COOP and CORP, and a `CSP_REPORT_ONLY` switch. Checked on a production build: headers present, the sign-in page renders in Chrome with no CSP violation.
- **Upload review**: confirmed the Phase 3 design (browser resize, single-use signed URLs to server-chosen paths, server check of size, type and magic bytes, bucket limits, per-user upload limit, no SVG). No change needed.
- **Index review** at generated volume (20k products, 40k sales / 200k sale lines and movements, 5k account payments; `EXPLAIN ANALYZE` and `pg_stat_statements`). Every hot path was already indexed except payments by business date: migration `20261209120000_payment_date_indexes` adds `customer_payment(received_on)` and `supplier_payment(paid_on)`. The sales list counted lines and returns with a relation `_count`, which made Prisma aggregate the whole `sale_item` table on every page (77 ms and growing); it now counts only the page's rows (24 ms). Results are in OPERATIONS.md §6.
- **Error monitoring**: structured JSON logs (`src/lib/logger.ts`, secrets redacted) for API 5xx and 429s and for the existing storage, auth, user and inventory warnings; request ids validated and taken from Vercel's `x-vercel-id` when present; `src/instrumentation.ts` logs page, Server Action and proxy failures with the digest the user sees; root `error.tsx` and `global-error.tsx` (with the new `retry`) show that reference; public `GET /api/health` for uptime monitors. Sentry was not added (needs the owner's approval; how to add it is in OPERATIONS.md).
- **Docs**: [DEPLOYMENT.md](DEPLOYMENT.md) (plans, regions, Supabase and Vercel setup, every environment variable, migrations and the first owner, go-live checklist, releases and rollback), [OPERATIONS.md](OPERATIONS.md) (monitoring, log events, backups with an off-site dump, restore and a restore drill, incident playbooks, maintenance, performance baseline), [USER_GUIDE.md](USER_GUIDE.md) for shop staff; README, ARCHITECTURE and BUSINESS_RULES updated.
- Tests: 525 in total (33 files). New: permission audit (static and runtime), security headers, logger and request ids, the write-limit backstop (unit); sign-in audit and limits, password-change limit, health check (integration).

**Changes from the original plan**
- **CSP without nonces.** Nonces need every page rendered per request, which Partial Prerendering rules out; the policy allows inline scripts (`'unsafe-inline'`) and still blocks every foreign origin. Next.js's experimental Subresource Integrity can tighten this later.
- The volume benchmark was a one-off run against the test database (it bulk-loads rows past the business rules), not a committed test; its method and numbers are in OPERATIONS.md.

**Your steps**
- Apply the new migration: `npm run db:deploy` (development database now; production before this release goes live).
- In your `.env` and in Vercel, set `AUDIT_LOG_ENABLED="true"` (or remove it), then sign in and check the audit log for the `auth.login` row.
- Before go-live: work through DEPLOYMENT.md §5 and do the restore drill in OPERATIONS.md §3.

## After Phase 8: Custom roles ✅ (2026-12-09)
- **Roles are managed in the app**: the owner creates roles (from scratch or copied from another role), sets their permissions, renames and deletes them (only while nobody holds them); built-in roles keep their names and the owner role keeps everything (USR-07).
- **Permission requirements** (USR-08): a permission that can't work alone brings what it needs (the editor ticks and unticks them together; the server refuses incomplete sets).
- **No escalation** (USR-09, USR-10): non-owners grant, remove and hand out only rights they hold, and can't reset the password of, deactivate or edit someone with more rights. This also closes a gap that existed before custom roles: anyone with `users.manage` could give out any non-owner role.
- Migration `20261209150000_custom_roles`: `role.normalized_name` (unique), a not-blank CHECK and a CHECK that custom role keys start with `custom_`, so they can never clash with a built-in key.
- New screen layout: role list (built-in and custom, users and permission counts) with a detail panel (select-all per area, requirement hints, unsaved-changes bar, Duplicate / Rename / Delete). The Users page only offers roles the signed-in user may give.
- Tests: 541 in total (34 files): requirement rules and the built-in roles satisfying them (unit); create, template copy, keys, duplicate names, rename, delete in use (including deactivated users), requirements, and the escalation rules for roles and user accounts (integration).

## After Phase 8: Till product grid ✅ (2026-12-09)
- **The till browses as well as searches**: products as photo cards (price, shop-floor stock with a low-stock mark, "already on the sale" count, Add button); one box for search and scan (a scanned code still adds at once); filters for category (with subcategories), brand, vehicle make/model/year and in-stock; sorts for best sellers (units sold in completed sales, last 90 days), name, price and stock.
- **Layout**: the grid fills the page; the sale opens in a right-side panel from the **Cart** button in the page header (next to Sales history), which shows the number of products and the total (a floating cart button appears once the header scrolls away). The panel is in numbered parts (1 Items with a scan box, 2 Customer, 3 Discount & totals, 4 Payment) with the total, change and Complete pinned at the bottom. F4/F8 open it at the customer / cash field; F9 opens it first and completes on the second press, so the total is always seen before charging.
- **Built to stay fast**: `GET /api/sales/catalog` (`sales.create`) returns one page of 24 per query with the total from a window count; the photo is looked up for the page's rows only; an exact SKU/barcode/part-number match always ranks first. The client debounces typing, cancels superseded requests, caches answers for a minute (never across a completed sale), keeps previous results visible while loading, memoizes cards, and lets off-screen cards skip layout (`content-visibility`). The filter choices come from `posCatalogOptions` (names only, `sales.create`), so a cashier without catalog access still gets them.
- No migration: the existing indexes cover it (`product_image(product_id, sort_order)`, `sale(sold_at)`, the product search indexes).
- Tests: 551 in total (34 files): query parsing (unit); search, paging and total, exact match first, unsellable products left out, category with subcategories, brand, in-stock, low stock, vehicle make/model/year, every sort (voided sales not counted), first photo, cost hidden from cashiers, permissions and filter choices (integration).

## Critical workflows (must be correct before UI polish)
1. Receive purchase → stock ↑, WAC updated, payable posted.
2. Complete sale → stock ↓ atomically, cost snapshotted, payment/credit posted.
3. Concurrent sales of the last units.
4. Customer payment → allocation → balance and invoice status.
5. Sales return → stock back (sellable or damaged), COGS reversed, refund or credit.
6. Purchase return → stock ↓, payable reduced.
7. Stock adjustment / damage → ledger + valuation.
8. Gross profit report reconciles with the ledgers.

## Risks & mitigations
| Risk | Mitigation |
|---|---|
| Next 16 / Cache Components differ from common examples (proxy, Suspense requirement, `instant`) | Read the bundled docs before each new pattern. Keep business data uncached |
| Prisma 7 changes (driver adapters, `prisma.config.ts`, new generator) and the RC on npm `latest` | Pin exact stable versions. Verify setup in Phase 1 before building on it |
| Supavisor transaction pooler + Prisma | Use the pooled URL at runtime and the direct URL for migrations. The pg adapter avoids named prepared statements. Integration tests run with the same settings |
| Serverless cold starts and connection limits on Vercel | Singleton Prisma client, pooler, small pool size per function |
| Stock/money corruption from bugs | DB CHECKs, append-only triggers, reconciliation tests, idempotency keys |
| Data entry at scale (initial catalog and opening stock) | Bulk opening-stock grid (Phase 3). CSV import postponed at your request (Q7) |
| Thermal printer variety | HTML print pages with 80 mm CSS, tested on the shop's actual printer |

## Open questions
Each has a default. I will proceed with the default unless you say otherwise.

| # | Question | Default |
|---|---|---|
| Q1 | Do you sell anything in fractional quantities (loose oil in litres, hose or wire by the metre)? | Yes, it is supported per product; pieces stay whole numbers |
| Q2 | Is the shop VAT/SSCL registered, i.e. must invoices show tax? | Tax is off (0%) but configurable |
| Q3 | Should transport and other purchase charges be added into product cost (landed cost)? | **Yes**, allocated by line value; purchase tax too (confirmed, Phase 4) |
| Q4 | Max discount a cashier may give without manager approval? | 10% |
| Q5 | Do all staff have their own email address for login? | Yes. If not, we use usernames mapped to internal emails, and the owner resets passwords |
| Q6 | Which receipt printer: 80 mm thermal, A4, or both? | Both layouts |
| Q7 | Do you have an existing product/stock list (Excel) to import? | **Postponed** (your decision, Phase 3). Opening stock is entered in the bulk grid |
| Q8 | Can a cashier sell on credit, or only managers? | Cashier can, within the customer's credit limit |
