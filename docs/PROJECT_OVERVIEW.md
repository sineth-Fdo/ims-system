# Project Overview — Vehicle Spare Parts Inventory Management System

> Status: **Phase 3 (Inventory foundation) complete.** Next: Phase 4 (Purchases).
> Last updated: 2026-12-08

## 1. Purpose

A production system for a real vehicle spare parts shop. The owner and employees use it every day to run:

- the spare parts catalog, including which vehicles each part fits
- stock: what is on the shelf, what came in, what went out, and why
- purchases from suppliers, and what the shop still owes them
- counter sales (POS), credit sales, and collecting money from customers
- returns in both directions
- reports on sales, purchases, stock value and gross profit

The two things that matter most are **correct stock** and **correct money**. Visual polish comes after them.

## 2. Users

| Role | Who | Primary activities |
|---|---|---|
| Owner / Admin | Shop owner | Everything, including users, settings, financial reports, voiding transactions |
| Manager | Senior staff | Products, suppliers, customers, purchases, sales, inventory, reports |
| Cashier | Counter staff | POS sales, customers, collecting customer payments, viewing stock |
| Stock Manager | Storekeeper | Products, receiving purchases, stock adjustments, stock history |

Roles are stored as data, with permissions attached to each role, so a new role can be added later without changing code. See [ARCHITECTURE.md §6](ARCHITECTURE.md#6-authentication--authorization).

## 3. Scope

### In scope (v1)
Modules 1–15 of the requirements: auth and users, dashboard, products, categories and brands, vehicle compatibility, suppliers, customers, purchases, POS and sales, customer credit, inventory, returns, reports (with PDF/Excel), audit logs and settings.

### Designed for, not built in v1
- **Multiple branches and warehouses.** The schema has `Branch` and `InventoryLocation` from day one. v1 seeds one branch ("Main Shop") and does not show branch screens.
- **Barcodes.** `Product` has a nullable unique `barcode` column. Scanning comes later; a USB scanner types into the existing search box, so that part needs no new code.

### Out of scope (v1)
Cash drawer and shift reconciliation, e-commerce, accounting ledger integration, SMS/email notifications, mobile app. These can be added later without schema changes to the core tables.

## 4. Technology stack (confirmed)

| Layer | Choice | Version notes |
|---|---|---|
| Framework | Next.js App Router | **16.5.0** (already installed). Breaking changes vs older versions: `middleware.ts` is now **`proxy.ts`**, and **Cache Components** (`cacheComponents: true`) is on, so request-time reads such as the session must sit behind `<Suspense>` |
| Language | TypeScript (strict) | 5.x |
| UI | React 19.3, Tailwind CSS 4.3 | Tailwind v4 (CSS-first config, no `tailwind.config.js`) |
| UI kit | shadcn/ui (Radix primitives, copied into repo), lucide-react, sonner | To be added in Phase 1 |
| Forms / validation | react-hook-form + zod 4 | The same zod schemas run on client and server |
| Database | Supabase PostgreSQL (PG 15+) | |
| ORM | Prisma **7.10.x (pinned)** | npm's `latest` tag for the `prisma` CLI currently points to an **8.0 release candidate**, so we pin exact stable versions |
| Auth | Supabase Auth via `@supabase/ssr` | Cookie-based sessions, validated on the server |
| Storage | Supabase Storage | Product images and shop logo |
| Charts | Recharts | Dashboard and reports |
| Excel export | exceljs | Phase 7 |
| Testing | Vitest; local Supabase (Docker) for integration tests | Docker is available on the dev machine |
| Hosting | Vercel + Supabase + GitHub | |

## 5. Starting point (inspected 2026-12-04, before Phase 1)

- A fresh `create-next-app` scaffold with one commit and a clean working tree.
- The `app/` directory is at the repo root (no `src/`). Phase 1 moves it to `src/app/` to match the agreed structure and updates the `@/*` path alias.
- `next.config.ts` already enables `cacheComponents`, `partialPrefetching`, `experimental.agentFeedback`, and a Turbopack rule for Tailwind.
- Installed: next, react, react-dom, tailwindcss, @tailwindcss/turbopack, eslint and typescript. Nothing else.
- **Missing (Phase 1):** Prisma and its pg adapter, the Supabase clients, zod, react-hook-form, the shadcn/ui set, Vitest, decimal handling (Prisma's `Decimal`), the Supabase CLI (dev dependency) and an `.env.example`.

## 6. Documentation map

| Document | Contents |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Layers, folder structure, request flow, auth, caching strategy, security, key decisions |
| [DATABASE_DESIGN.md](DATABASE_DESIGN.md) | Entities, relationships, constraints, indexes, concurrency and costing mechanics |
| [BUSINESS_RULES.md](BUSINESS_RULES.md) | Stock, sales, purchases, credit, returns and costing rules, written so they can be tested |
| [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) | Phase-by-phase plan, deliverables, exit criteria, risks, open questions |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Vercel + Supabase setup, environment variables, first-deploy checklist, releasing updates |
| [OPERATIONS.md](OPERATIONS.md) | Monitoring, logs, backups, restore, incidents, maintenance, performance baseline |
| [USER_GUIDE.md](USER_GUIDE.md) | How shop staff use the system, by task |
