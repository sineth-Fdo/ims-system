# Vehicle Spare Parts Inventory Management System

Stock, purchasing, point of sale and customer credit for a vehicle spare parts shop.
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Prisma 7 · Supabase (Postgres, Auth, Storage).

**Status:** Phases 1 (Foundation), 2 (Master data), 3 (Inventory foundation), 4 (Purchases), 5 (Sales & POS), 6 (Customer credit) and 7 (Dashboard & reports) are complete. See [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

| Document | What's in it |
|---|---|
| [docs/PROJECT_OVERVIEW.md](docs/PROJECT_OVERVIEW.md) | Scope, users, stack |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layers, auth, request flow, security |
| [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) | Tables, constraints, concurrency, costing |
| [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md) | Testable business rules and the default role permissions |
| [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) | Phases, progress, risks |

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

`AUDIT_LOG_ENABLED`: set it to `"false"` to stop writing audit rows (development only, to save
database space). Any other value, or leaving it unset, keeps audit logging on. The audit log page
shows a warning while it is off. Integration tests always run with it on.

## Deployment (summary)

Full runbook arrives in Phase 8. The essentials:

1. **Supabase project**
   - Auth → disable public sign-ups and set the Site URL to the app URL.
   - Paste `supabase/templates/recovery.html` into Auth → Email Templates → Reset Password.
   - Use a Postgres 15+ database.
2. **Vercel environment variables**
   - `DATABASE_URL`: the **transaction pooler** URL (port 6543). The app logs a warning at start-up if a Supabase URL on another port is used.
   - `DIRECT_URL` is not needed on Vercel: only migrations use it, and they run from your machine.
   - The Supabase URL and keys, and `NEXT_PUBLIC_APP_URL`.
   - `CRON_SECRET` for the daily clean-up job (Vercel's Hobby plan allows daily cron jobs).
   - Do **not** set `AUDIT_LOG_ENABLED=false` in production. Leave it unset or `"true"`.
3. **Migrations** run as a deliberate step, not on every build: `npm run db:deploy`, then `npm run db:seed` (first deploy only creates the owner).
