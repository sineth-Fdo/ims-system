# Architecture

## 1. Guiding principles

1. **Correctness of stock and money comes first.** Every stock or balance change is an append-only ledger row, written in the same database transaction as the document that caused it.
2. **The server decides.** Prices, discounts, totals, costs, user IDs and stock levels are recalculated or looked up on the server. Values the client sends are treated as requests.
3. **Defense in depth.** Rules are enforced in the service layer *and* by database constraints and triggers, so a bug in one layer cannot corrupt data.
4. **One deployable app.** A single Next.js application on Vercel, with Supabase for Postgres, Auth and Storage. No separate backend and no queues in v1.
5. **Abstractions only where they pay off.** Services hold the business logic. Repositories exist only where raw SQL or reuse justifies them (inventory and ledgers).

## 2. High-level view

```
 Browser (React client components: POS, forms, tables)
   │  fetch('/api/...')  JSON                      ▲ RSC stream (HTML/flight)
   ▼                                               │
 ┌─────────────────────── Next.js 16 on Vercel (Node runtime) ───────────────────────┐
 │ proxy.ts ─ refreshes Supabase session cookie, optimistic redirect to /login       │
 │                                                                                   │
 │ Route Handlers (app/api/**/route.ts)        Server Components (app/(dashboard)/**) │
 │   parse → authenticate → validate(zod)        authenticate → call services (reads) │
 │        └──────────────┬──────────────────────────────┘                             │
 │                       ▼                                                            │
 │              services/*.service.ts  ── permission checks, business rules,          │
 │                       │                transactions, audit logging                 │
 │                       ▼                                                            │
 │        repositories/* (inventory, ledgers: raw SQL)   +   Prisma Client            │
 └───────────────────────┬───────────────────────────────────────────┬───────────────┘
                         ▼                                           ▼
          Supabase Postgres (Supavisor pooler)          Supabase Auth / Storage
```

### Why Route Handlers for writes and Server Components for reads
- **Reads.** Server Components call services directly in-process. There is no HTTP hop to our own API and no duplicate fetching code.
- **Writes.** They go through Route Handlers (`POST/PATCH/DELETE /api/...`), as the requirements ask. This gives an explicit, versionable HTTP API that integration tests can call, and that a future barcode-scanner or mobile client can reuse.
- Both entry points call the **same service functions**, so the business rules live in one place.
- After a successful write, the client calls `router.refresh()` to re-render the server data.

> Server Actions would also work. They are public POST endpoints too, so they would need the same auth and validation. We are not using them, to keep a single mutation path.

## 3. Folder structure

```
src/
  app/
    (auth)/login/  (auth)/reset-password/
    (dashboard)/
      layout.tsx                 # sidebar + header shell; session read inside <Suspense>
      dashboard/ products/ categories/ brands/ vehicles/ suppliers/ customers/
      purchases/ sales/ pos/ inventory/ returns/ reports/ users/ settings/ audit-logs/
    api/
      auth/ products/ categories/ brands/ vehicles/ suppliers/ customers/
      purchases/ sales/ payments/ returns/ inventory/ reports/ users/ settings/ uploads/
    print/                       # print-optimized invoice/receipt/report pages (A4 + 80mm)
  components/
    ui/                          # shadcn/ui primitives (button, dialog, table, ...)
    layout/                      # sidebar, header, breadcrumbs, page-header
    data-table/                  # reusable server-paginated table, filters, search
    dashboard/ products/ purchases/ sales/ pos/ inventory/ customers/ reports/
  lib/
    prisma.ts                    # singleton Prisma client with pg driver adapter
    supabase/                    # server.ts, browser.ts, admin.ts (service role, server-only)
    auth/                        # getCurrentUser() DAL, requireUser(), session helpers
    permissions/                 # permission keys, role defaults, can()/requirePermission()
    validations/                 # zod schemas per module
    api/                         # route-handler wrapper: auth, zod parsing, error mapping
    errors.ts                    # AppError, NotFound, Forbidden, Conflict, InsufficientStock...
    money.ts                     # Decimal helpers, rounding rules
    dates.ts                     # Asia/Colombo day/month boundaries
    constants/
  services/                      # business logic (one per module)
  repositories/                  # inventory.repository.ts, ledger.repository.ts, sequence.repository.ts
  types/
prisma/
  schema.prisma
  migrations/
  seed.ts                        # roles, permissions, default branch/locations, payment methods, settings
prisma.config.ts                 # Prisma 7 configuration (datasource URLs, migrations path)
supabase/                        # local Supabase config, storage policies (Supabase CLI)
tests/
  unit/                          # pure calculations (pricing, WAC, allocations, permissions)
  integration/                   # services against a real local Postgres
src/proxy.ts                     # Next 16 replacement for middleware.ts
src/app/auth/confirm/route.ts    # email-link landing (password reset)
src/lib/api/client.ts            # browser fetch helper (unwraps {data}, maps {error} to form errors)
src/components/forms/            # react-hook-form + zod field components, useApiForm()
```

## 4. Request lifecycle (write example: complete a sale)

1. The POS client sends `POST /api/sales` with `{ idempotencyKey, customerId?, items:[{productId, quantity, discount?}], payments:[...] }`. It sends **no prices and no totals**.
2. The route handler wrapper `withApi()`:
   - authenticates the request: validates the Supabase session server-side, loads `UserProfile`, and rejects inactive users
   - checks the permission `sales.create`
   - parses the body with the zod schema; on failure it returns `422` with field errors
3. `salesService.completeSale(ctx, input)` runs everything inside **one Postgres transaction**:
   - Idempotency: if a sale with this `idempotencyKey` exists, return it and do nothing else.
   - Load current selling prices and validate discounts against role limits.
   - Atomic conditional stock decrement per line (see DATABASE_DESIGN §6). If any line is short, roll back the whole sale with `409 INSUFFICIENT_STOCK` and the affected products.
   - Snapshot the weighted average cost into `SaleItem.unitCost`.
   - Write the `Sale`, `SaleItem`, `SalePayment`, `StockTransaction` and `CustomerLedgerEntry` rows (credit sales) and the `AuditLog` entry.
   - Allocate the invoice number from `DocumentSequence` under a row lock.
4. Returns `201` with the sale summary. The client shows the receipt and links to `/print/sales/{id}`.

Errors use one JSON envelope: `{ error: { code, message, details? } }`. `AppError` subclasses map to HTTP status codes. Unexpected errors are logged server-side and returned as a generic `500` with no stack traces.

## 5. Next.js 16 specifics that shape the design

| Fact (from `node_modules/next/dist/docs`) | Consequence |
|---|---|
| Middleware is renamed **Proxy** (`src/proxy.ts`). It is for optimistic checks only, not full authorization | `proxy.ts` only refreshes the Supabase auth cookie and redirects anonymous users to `/login`. Real checks happen in the DAL and services |
| **Cache Components** is on: data fetching is dynamic by default, and reading `cookies()` outside `<Suspense>` is a build error | The dashboard layout reads the session inside a `<Suspense>` boundary. Pages that must block on auth use `export const instant = false` |
| Route Handlers are not cached unless `use cache` is used; the `dynamic` and `runtime` exports are not allowed | All business data stays uncached (live stock and balances). `use cache` + `cacheTag` may be used later for rarely changing data such as settings, categories and makes |
| Navigation preserves route state with React `<Activity>` | Useful for POS: the cart survives navigating away and back. Forms must reset explicitly after a successful submit |
| With **Partial Prefetching**, `cookies()` can resolve during a *runtime prerender*, where reading the clock or randomness is an error (`await io()` is required first) | `createSupabaseServerClient()` calls `await io()` after `cookies()`, because the Supabase auth client reads `Date.now()` as soon as it is created. *Learned in Phase 1: the build passed, and the error only showed in runtime server logs* |
| `Math.random()` / `Date.now()` inside a component that is part of the static shell is a build error | Skeletons use deterministic widths. A "current year" is computed on the server in the shop timezone and passed down as a prop |

## 6. Authentication & authorization

### Authentication (Supabase Auth)
- Email and password login through `@supabase/ssr`, with HTTP-only cookies.
- `proxy.ts` refreshes the session token on each request, as Supabase SSR requires.
- `getCurrentUser()` is the **Data Access Layer**, a server-only module. It:
  1. validates the JWT with `supabase.auth.getClaims()` (verifies the signature, not merely decodes it)
  2. loads `UserProfile` together with its role and permissions from Postgres
  3. rejects the user if the profile is missing or `isActive = false`
  4. is memoized per request with React `cache()`
- **Creating employees.** The owner creates the account in the UI. The server uses the Supabase **Admin API** (service-role key, server-only) to create the auth user, then inserts the `UserProfile` in the same flow.
- **Deactivating.** Sets `isActive = false` *and* bans the auth user in Supabase, so existing sessions die on the next refresh.
- **Login and logout** go through our Route Handlers (`/api/auth/login`, `/api/auth/logout`), not the browser SDK. That lets the server rate-limit attempts, audit logins and failures, and refuse accounts whose profile is inactive. Every failure returns the same "Invalid email or password." message, so the response never reveals which accounts exist.
- **Password reset.** The email link points to `/auth/confirm?token_hash=…&type=recovery` (template: `supabase/templates/recovery.html`). The route verifies the token with `verifyOtp` and opens `/reset-password` with a short-lived session.
  - *Why not the default PKCE link:* PKCE needs a cookie from the browser that requested the reset, so it fails when the email is opened on another device, such as a phone. That failure was confirmed in Phase 1 testing.
  - The owner can also set a password directly from the Users screen.
- **Creating employees** has to coordinate two systems, so the order is fixed: create the Supabase login, then the profile and audit row in one DB transaction. If the DB step fails, the login is deleted again, which leaves no orphan accounts.

### Authorization (RBAC)
- Tables: `Role`, `Permission`, `RolePermission`, plus `UserProfile.roleId`.
- Permission keys are **defined in code** (`lib/permissions/keys.ts`, e.g. `products.update`, `sales.void`, `inventory.adjust`, `reports.financial`) and seeded into the database. Default role-to-permission mappings are also seeded. The owner can edit the mappings later.
- The `owner` role is a system role. It always has every permission, and the last active owner cannot be deactivated.
- Checks happen in **services**, through `requirePermission(ctx, key)`, so every entry point is covered. The UI hides what a user cannot do, but only for convenience.
- Some limits are numeric rather than yes/no. For example, the maximum discount % without override comes from settings and is checked by the sales service.

## 7. Database access

- Prisma 7 with the `@prisma/adapter-pg` driver adapter.
- **Runtime** connects through Supabase's Supavisor **transaction-mode pooler** (port 6543), which suits serverless. **Migrations** use the **direct/session** connection.
- **Interactive transactions** (`prisma.$transaction(async tx => …)`) are used for every multi-row business operation. Isolation is READ COMMITTED combined with row locks taken by atomic `UPDATE … WHERE … RETURNING`. DATABASE_DESIGN §6 explains why that is enough.
- Raw SQL (`tx.$queryRaw`) is used only in the repositories, for things Prisma cannot express atomically: conditional stock decrement, the weighted average cost update and sequence allocation.
- **Supabase Data API lockdown.** Supabase exposes the `public` schema over its REST API through the anon key. All our access goes through Prisma, so the migrations **enable RLS on every table with no policies**. That blocks the REST API completely, while our server-side Prisma role bypasses RLS.

## 8. File storage

- A Supabase Storage bucket `product-images`: **public read** (product photos are not sensitive, and public URLs can be cached by the CDN) and **no anonymous or authenticated writes**.
- Upload flow:
  1. The client asks `POST /api/uploads/product-image` with `{productId, fileName, contentType, size}`.
  2. The server checks the permission, the MIME type (jpeg/png/webp) and the size (≤ 5 MB), then returns a **signed upload URL** for a server-generated path `products/{productId}/{uuid}.{ext}`.
  3. The browser uploads directly to Storage. This avoids Vercel's ~4.5 MB request body limit.
  4. The client calls `POST /api/products/{id}/images` to confirm. The server checks that the object exists and inserts a `ProductImage` row with its metadata.
- Images are never stored in Postgres. Deleting an image removes both the row and the object.

## 9. Security checklist (applies to all phases)

- Secrets live only in environment variables. `SUPABASE_SERVICE_ROLE_KEY` and `DATABASE_URL` are imported only from `server-only` modules, and nothing secret gets the `NEXT_PUBLIC_` prefix.
- Every API route goes through `withApi()` (or `withPublicApi()` for login and reset), which handles auth, permissions, zod validation and error mapping. The unit test `route-guards.test.ts` fails if any handler is unwrapped.
- **CSRF:** session cookies are `SameSite=Lax`, and `withApi` also rejects state-changing requests whose `Origin` header doesn't match the host.
- **Baseline security headers** (frame denial, nosniff, referrer policy, HSTS) are set in `next.config.ts`. A full nonce-based CSP comes in Phase 8.
- Writes that create documents (sales, purchases, payments, returns) require an `idempotencyKey` with a unique constraint, which protects against double clicks and network retries.
- Rate limiting: Supabase Auth already rate-limits login and reset. Our own sensitive endpoints (user creation, password set, payments, voids) use a small **Postgres-backed fixed-window limiter** (`RateLimitBucket` table), so no Redis is needed.
- The audit log is append-only and enforced by a database trigger. It records login, user and permission changes, product changes, documents, adjustments, payments and voids.
- During development, audit writes can be switched off with `AUDIT_LOG_ENABLED=false` to save database space. `recordAudit()` then does nothing; services keep calling it, so turning it back on needs no code change. Anything other than exactly `"false"` keeps logging on, so a missing variable in production cannot disable the audit trail.
- Uploads are validated server-side, use server-chosen object paths, and rely on bucket policies.
- Security headers (CSP, frame-ancestors, referrer-policy) are set in `next.config.ts` headers.

## 10. Money, quantities, time

- **Money** is `Decimal(14,2)` in the database and Prisma `Decimal` (decimal.js) in TypeScript. JS `number` is never used for money. Line amounts are rounded half-up to 2 decimal places, and totals are sums of the rounded lines.
- **Unit cost** is `Decimal(14,4)`, because weighted average cost needs extra precision.
- **Quantity** is `Decimal(12,3)`, which allows loose oil by the litre. `Product.allowFractionalQty` (default false) makes services reject fractions for items counted in pieces. *(Open question Q1.)*
- **Currency** is LKR, taken from settings. It is stored per document as `currencyCode`, so a future multi-currency setup does not break history.
- **Time** is stored as `timestamptz` (UTC). "Today" and "this month" are computed in **Asia/Colombo**, a setting called `timezone`.

## 11. Printing & exports

- Invoices, receipts and purchase documents are **print-optimized HTML pages** (`/print/...`) with A4 and 80 mm thermal CSS. This gives the most reliable results on shop receipt printers, and "Save as PDF" comes free.
- Reports export to **Excel** server-side with exceljs, and to **PDF** through the same print pages. If emailed or server-generated PDFs are needed later, we add a server PDF renderer then.

## 12. Observability & operations

- Structured server logs via `console` (Vercel log drains). Errors are reported with a request id.
- Vercel deploys a preview for each PR and production from `main`. Migrations run with `prisma migrate deploy` as a deliberate step before promoting a release. They never run automatically on the build.
- Backups: Supabase daily backups (with point-in-time recovery on paid plans). Recovery steps go in the Phase 8 runbook.

## 13. Module dependencies

```
Auth/Users ─► Settings ─► Categories, Brands, Vehicles ─► Products ─► Inventory (locations, ledger)
                                                   │                       │
                         Suppliers ────────────────┼──► Purchases ─────────┤──► Purchase returns
                         Customers ── Credit ledger┼──► Sales / POS ───────┘──► Sales returns
                                                   └──► Dashboard & Reports (read-only over all)
Audit log: cross-cutting, used by every service from Phase 1 onward.
```
