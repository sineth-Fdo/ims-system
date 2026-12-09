# Vehicle Spare Parts Inventory Management System

Stock, purchasing, point of sale and customer credit for a vehicle spare parts shop.
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Prisma 7 · Supabase (Postgres, Auth, Storage).

**Status:** all eight planned phases are complete: foundation, master data, inventory, purchases, sales & POS, customer credit, dashboard & reports, and hardening & production readiness. See [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

| Document | What's in it |
|---|---|
| [docs/PROJECT_OVERVIEW.md](docs/PROJECT_OVERVIEW.md) | Scope, users, stack |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layers, auth, request flow, security |
| [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) | Tables, constraints, concurrency, costing |
| [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md) | Testable business rules and the default role permissions |
| [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) | Phases, progress, risks |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Going live on Vercel + Supabase, environment variables, releasing updates |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Monitoring, logs, backups and restore, incidents |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | Guide for shop staff |

## Local development

Prerequisites: Node.js 24+, Docker (for the local Supabase stack).

```bash
npm install                      # also generates the Prisma client
npx supabase start               # local Postgres + Auth + Storage + Mailpit in Docker
npx supabase status              # prints the local URL and keys
cp .env.example .env             # then fill in the publishable/secret keys from `supabase status`
npm run db:deploy                # apply migrations
npm run db:seed                  # roles, permissions, branch, payment methods, vehicle makes, image bucket, first owner
npm run dev                      # http://localhost:3000
```

Sign in with `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` from `.env`, then change the password
under **My profile**. Emails sent locally (password reset) appear in Mailpit at http://127.0.0.1:54324.

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | Generate route types and run `tsc` |
| `npm run lint` | ESLint |
| `npm test` | All tests (unit and integration) |
| `npm run test:unit` | Fast tests, no database |
| `npm run test:integration` | Service tests against a fresh `TEST_DATABASE_URL` database (recreated each run) |
| `npm run check:vercel` | Reproduce a Vercel build locally: clean copy, fresh install with an empty npm cache and without your `~/.npmrc`, build with no secrets. `-- --head` checks only the last commit |
| `npm run db:migrate` | Create and apply a migration in development (`prisma migrate dev`) |
| `npm run db:deploy` | Apply pending migrations (CI and production) |
| `npm run db:seed` | Idempotent reference data; creates the first owner if none exists |

### Writing migrations

Prisma manages tables, indexes and foreign keys. Things Prisma doesn't model are added by hand
to the generated `migration.sql` (create it with `npx prisma migrate dev --create-only`):
CHECK constraints, triggers, and **row level security for every new table**. Copy the RLS
block from `prisma/migrations/*_foundation/migration.sql`. The integration test
`db-guards.test.ts` fails if any table lacks RLS.

Never edit a migration that has already been applied. Add a new one instead.

### Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and every pull request, with three jobs:
lint + type check + unit tests; integration tests against a throwaway Postgres 17 service; and
`npm run check:vercel`. It uses no repository secrets. The build must not need any: pages that
read the database wait for a real request (`await connection()` or the session read) before
querying, and the Prisma client is created on first use.

Install from the public npm registry only (a project `.npmrc` with `registry=https://registry.npmjs.org/`). A lockfile that points
at a private registry installs fine on a logged-in machine but fails on Vercel and CI with `E401`.

## Environment variables

See [.env.example](.env.example). Only `NEXT_PUBLIC_*` values reach the browser.
`SUPABASE_SECRET_KEY` and the database URLs are server-only. Modules that use them import
`server-only`, so bundling them for the browser fails the build.

`CRON_SECRET`: a long random string (e.g. `openssl rand -hex 32`). Vercel sends it to the daily
clean-up job (`/api/cron/file-cleanup`, scheduled in `vercel.json`). Without it the job refuses to run.

`DATABASE_POOL_MAX` (optional): connections per server instance. Defaults to 2 on Vercel and 5 locally.

`AUDIT_LOG_ENABLED`: `"true"` (the `.env.example` value) or unset keeps the audit trail on. Only
exactly `"false"` turns it off, and only for local development; the audit log page then shows a
warning. Integration tests always run with it on.

`LOG_LEVEL` (optional): `debug`, `info` (default), `warn` or `error`. Server logs are one JSON
object per line (`src/lib/logger.ts`).

`CSP_REPORT_ONLY` (optional): `"true"` sends the Content-Security-Policy as report-only, to trial
a policy change without blocking anything.

The full table, with production values, is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#4-vercel-project).

## Deployment and operations

- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): Supabase and Vercel setup, environment variables,
  migrations and the first owner, the go-live checklist, and how to release updates.
- [docs/OPERATIONS.md](docs/OPERATIONS.md): uptime check (`/api/health`), structured logs and
  request ids, backups and restore (with a drill), incident playbooks, maintenance.

In short: migrations run as a deliberate step from your machine (`npm run db:deploy` with the
production `DIRECT_URL`), never during the Vercel build; `DATABASE_URL` on Vercel is the
transaction pooler (port 6543); `AUDIT_LOG_ENABLED` is never `"false"` in production.
