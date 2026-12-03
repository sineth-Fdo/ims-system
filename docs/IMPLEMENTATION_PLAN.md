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

## Phase 2: Master data
- `pg_trgm` extension + trigram indexes; Supabase Storage bucket and policies; shop logo upload.
- Categories (2-level tree), brands.
- Products: CRUD, archive, search (name/SKU/part number, trigram), filters, sort and pagination, duplicate SKU/MPN handling, alternate/OEM part numbers.
- Product images via Supabase Storage (bucket, policies, signed upload, confirm, reorder, primary image).
- Vehicles: makes, models, engines, variants; compatibility editor on the product page; "find parts for vehicle" search.
- Suppliers and customers: CRUD, search, detail pages. History tabs are filled in by later phases.
- **Tests:** product validation, SKU uniqueness, MPN normalization/duplicates, compatibility year-range search.

## Phase 3: Inventory foundation
- InventoryLevel, StockTransaction and StockAdjustment(+Item) migrations.
- `inventory.repository.ts`: atomic increase (with WAC), atomic decrease, move between locations, reconciliation query.
- Opening stock entry (per product and bulk), adjustments (count correction, missing, found, damage move, write-off).
- Stock levels page, product stock card (ledger with running quantity), low and out-of-stock lists.
- **Tests:** WAC math, negative stock prevention, **concurrent decrement test** (N parallel requests), ledger = level reconciliation, append-only trigger.

## Phase 4: Purchases
- Purchase draft create/edit, receive (atomic), cancel draft, supplier invoice uniqueness, landed cost allocation.
- Supplier payments with allocations, supplier ledger, outstanding payables, supplier purchase history.
- Purchase returns (from MAIN or DAMAGED).
- Printable purchase document / GRN.
- **Tests:** totals and landed cost, receiving updates stock and WAC, double-receive is impossible, payment status transitions, overpayment rejection, return quantity limits.

## Phase 5: Sales & POS
- POS screen: fast search (name/SKU/part number/vehicle), keyboard-first cart, line and invoice discounts, customer picker / walk-in, split payments, change calculation, idempotent submit.
- Tax rates (`TaxRate` table, tax settings UI).
- Sale completion service (SAL-01…11), invoice numbering, receipt (80 mm) and invoice (A4) print pages.
- Sales history and detail, void (reversal).
- Sales returns (sellable or damaged, refund or account credit).
- **Tests:** server-side pricing ignores client totals, discount limits, insufficient stock rollback, idempotency, concurrent last-unit sale, void reversal, return limits, COGS snapshot.

## Phase 6: Customer credit
- Credit sale rules (limit, override), due dates.
- Customer payments with FIFO / manual allocation, receipts, void by reversal.
- Customer account statement (running balance), outstanding and overdue ageing report.
- **Tests:** balance derivation, partial payments, allocation, credit limit enforcement, return credit, statement opening balance.

## Phase 7: Dashboard & reports
- Dashboard cards and charts (all from queries; cost figures only for users with `reports.financial`).
- Sales reports (daily/weekly/monthly/custom, by employee/product/customer/payment method).
- Purchase reports, inventory reports (valuation, movement, damaged, slow-moving), financial reports (revenue, COGS, gross profit, receivables, payables).
- Excel export (exceljs) and print/PDF views.
- **Tests:** profit calculation with returns and WAC changes, timezone day boundaries, report totals match ledgers.

## Phase 8: Hardening & production readiness
- Permission audit of every route (an automated test enumerates the route handlers and checks that each one uses `withApi`).
- Audit log viewer (owner). ✅ Done in Phase 1.
- **Turn audit logging back on:** remove `AUDIT_LOG_ENABLED=false` from every environment (or set `"true"`), then check that a login creates an `auth.login` row.
- Rate limits on sensitive endpoints, security headers, upload review.
- Index review with `EXPLAIN` on generated volume (e.g. 20k products, 200k sales lines).
- Error monitoring (structured logs + request IDs; optional Sentry if approved).
- Docs: README, setup, Vercel + Supabase deployment, environment variables, backup/restore runbook, user guide.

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
| Data entry at scale (initial catalog and opening stock) | CSV import for products and opening stock (proposed for Phase 3 if wanted, see Q7) |
| Thermal printer variety | HTML print pages with 80 mm CSS, tested on the shop's actual printer |

## Open questions
Each has a default. I will proceed with the default unless you say otherwise.

| # | Question | Default |
|---|---|---|
| Q1 | Do you sell anything in fractional quantities (loose oil in litres, hose or wire by the metre)? | Yes, it is supported per product; pieces stay whole numbers |
| Q2 | Is the shop VAT/SSCL registered, i.e. must invoices show tax? | Tax is off (0%) but configurable |
| Q3 | Should transport and other purchase charges be added into product cost (landed cost)? | Yes, allocated by line value |
| Q4 | Max discount a cashier may give without manager approval? | 10% |
| Q5 | Do all staff have their own email address for login? | Yes. If not, we use usernames mapped to internal emails, and the owner resets passwords |
| Q6 | Which receipt printer: 80 mm thermal, A4, or both? | Both layouts |
| Q7 | Do you have an existing product/stock list (Excel) to import? | Add CSV import for products and opening stock in Phase 3 |
| Q8 | Can a cashier sell on credit, or only managers? | Cashier can, within the customer's credit limit |
