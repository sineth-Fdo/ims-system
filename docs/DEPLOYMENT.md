# Deployment: Vercel + Supabase

How to put the system into production for a shop, and how to release updates afterwards.
Day-to-day operations (monitoring, backups, restore, incidents) are in [OPERATIONS.md](OPERATIONS.md).

## 1. What you need

| Service | Plan for a live shop | Why |
|---|---|---|
| **Supabase** (Postgres, Auth, Storage) | **Pro** | Free projects have no automatic backups and are paused after a week without activity. Pro has daily backups (7 days) and optional point-in-time recovery. |
| **Vercel** (hosting) | **Pro** | Vercel's Hobby plan is for non-commercial use only. A shop's business system is commercial use. |
| A domain (optional) | Any registrar | e.g. `stock.yourshop.lk`. Without one the app runs on `*.vercel.app`. |

Create both accounts **in the shop owner's name** (or a company email the owner controls), with
the developer invited as a member. The owner then keeps the data and the billing if the developer
changes. Check current prices on both sites before quoting them.

**Region.** Put the database and the app in the same region, as close to the shop as possible:
Supabase **South Asia (Mumbai) `ap-south-1`** and Vercel function region **Mumbai `bom1`**
(Vercel → Project → Settings → Functions → Function Region). Every page makes several database
queries; an app far from its database is slow no matter how fast the queries are.

## 2. Supabase project

1. Create the project (Postgres 15 or newer; new projects are 17). Save the database password in
   a password manager: you need it for the connection strings.
2. **Auth → Sign In / Providers**
   - Email provider: on. **Allow new users to sign up: off** (staff accounts are created by the owner inside the app).
   - Confirm email: off is fine (the owner creates accounts with a password).
3. **Auth → URL Configuration**
   - Site URL: the production URL, e.g. `https://stock.yourshop.lk`.
   - Redirect URLs: the same URL with `/**` (and the preview URL pattern if you use previews).
4. **Auth → Emails → Templates → Reset Password**: paste `supabase/templates/recovery.html`.
   It links to `/auth/confirm`, which works when the email is opened on another device.
5. **Auth → Emails → SMTP** (recommended): Supabase's built-in mailer is limited to a few emails
   per hour and is meant for testing. Connect an SMTP service (e.g. Resend, Brevo, Amazon SES) so
   password-reset emails arrive reliably.
6. **Project Settings → API Keys**: copy the **publishable** key and create a **secret** key.
   The secret key bypasses all security: it goes only into Vercel's server-side environment
   variables, never into code, chat messages or the browser.
7. **Connect** (top bar) → copy two connection strings:
   - **Transaction pooler** (port **6543**) → `DATABASE_URL` (the app).
   - **Session pooler** or direct connection (port **5432**) → `DIRECT_URL` (migrations).

Storage needs no setup by hand: `npm run db:seed` creates the `public-images` bucket with its size
and type limits.

## 3. Database: migrations and the first owner

Migrations run **from your machine**, as a deliberate step. They never run during a Vercel build,
so a broken build can't half-migrate the database.

```bash
# In a terminal with the production values exported (do not save them in the repo's .env):
export DIRECT_URL="postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"
export DATABASE_URL="postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"
export NEXT_PUBLIC_SUPABASE_URL="https://<ref>.supabase.co"
export SUPABASE_SECRET_KEY="sb_secret_…"
export SEED_OWNER_EMAIL="owner@yourshop.lk"
export SEED_OWNER_PASSWORD="a-long-temporary-password"
export SEED_OWNER_NAME="Shop Owner"

npm run db:deploy   # applies every pending migration (prisma migrate deploy)
npm run db:seed     # roles, permissions, branch, locations, payment methods, starter vehicle makes, image bucket, first owner
```

The seed is safe to run again: it never overwrites the shop's own changes and creates the owner
only if no owner exists. Sign in as the owner and change the temporary password at once
(**My profile**).

## 4. Vercel project

1. Import the Git repository. Framework: Next.js (detected). Build command and output: defaults
   (`npm run build` runs `prisma generate && next build`). Node.js version: 24.x (`package.json` engines).
2. **Environment variables** (Production; add Preview too if previews should work):

| Variable | Value | Notes |
|---|---|---|
| `DATABASE_URL` | Transaction pooler URL (port **6543**) | Required. The app logs `db.not_using_pooler` at start-up if a Supabase URL on another port is used. |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` | Required. Also used **at build time** for the Content-Security-Policy, so it must be set for the build environment (Vercel's default). |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` | Required. Safe for the browser. |
| `SUPABASE_SECRET_KEY` | `sb_secret_…` | Required. **Server only. Never prefix it with `NEXT_PUBLIC_`.** |
| `NEXT_PUBLIC_APP_URL` | `https://stock.yourshop.lk` | Required. Used in password-reset links. |
| `CRON_SECRET` | 32+ random characters (`openssl rand -hex 32`) | Required for the daily image clean-up job; without it the job refuses to run. |
| `AUDIT_LOG_ENABLED` | `true` (or leave unset) | **Never `false` in production.** Only exactly `"false"` turns the audit trail off. |
| `DATABASE_POOL_MAX` | unset | Optional. Connections per server instance; default 2 on Vercel. |
| `LOG_LEVEL` | unset | Optional: `debug`, `info` (default), `warn`, `error`. |
| `CSP_REPORT_ONLY` | unset | Optional. `true` sends the Content-Security-Policy in report-only mode, to trial a change. |

   `DIRECT_URL`, the `SEED_OWNER_*` values and `TEST_DATABASE_URL` are **not** needed on Vercel.
3. Deploy. The cron job in `vercel.json` (`/api/cron/file-cleanup`, daily 03:00 Sri Lanka time)
   is registered automatically.
4. **Domain** (optional): Vercel → Project → Domains → add `stock.yourshop.lk` and create the DNS
   record it shows. Then update `NEXT_PUBLIC_APP_URL` and Supabase's Site URL to match, and redeploy.

## 5. After the first deploy: checklist

- [ ] `https://<your-domain>/api/health` answers `{"data":{"status":"ok","database":"ok",…}}`.
- [ ] Sign in as the owner works. **Audit log** shows an `auth.login` row with your IP address, and no "Audit logging is switched off" warning.
- [ ] Settings → Shop: name, address, phone, logo (the logo upload proves Storage works). Settings → Numbering, Sales & inventory, Payment methods, Tax.
- [ ] Users: create each staff member with the right role; sign in once as a cashier to check what they can see.
- [ ] "Forgot password" from the sign-in page delivers an email whose link opens the reset page.
- [ ] Print a test receipt on the shop's printer (80 mm or A4) from a test sale, then void the test sale (same day).
- [ ] Response headers include `content-security-policy` and `strict-transport-security` (browser dev tools → Network → any page).
- [ ] An uptime monitor watches `/api/health` (see OPERATIONS.md §1).
- [ ] Backups are on (Supabase Pro) and the first off-site backup is taken (OPERATIONS.md §2).

## 6. Releasing an update

1. Merge to `main` only after CI is green (lint, types, unit and integration tests, Vercel build check).
2. **If the release contains a new migration** (`prisma/migrations/<timestamp>_<name>/`):
   1. Read the migration SQL. Adding tables, columns with defaults, or indexes is safe while the shop works. Anything that rewrites or locks a large table goes out of hours.
   2. Take an on-demand backup (OPERATIONS.md §2).
   3. Apply it **before** the new code goes live: `npm run db:deploy` with the production `DIRECT_URL`.
      The code that is live now keeps working with the added columns or indexes.
3. Vercel deploys `main` to production. Check `/api/health` and sign in.
4. To roll back the code: Vercel → Deployments → the previous deployment → **Instant Rollback**.
   Migrations are not rolled back; they are written to be backward compatible with the previous
   release, and a real fix is a new migration.

Never edit a migration that has already been applied anywhere. Never run `prisma migrate dev`
or `prisma db push` against production.

## 7. Security configuration in place

- **Headers** (every response, `src/lib/security-headers.ts`): Content-Security-Policy (only this
  site and its Supabase project; no plugins, no framing, no form posts elsewhere), HSTS (2 years),
  `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy, a Permissions-Policy that turns
  off camera, microphone, location, payment and USB, and cross-origin opener/resource isolation.
  The CSP has no nonces: Partial Prerendering serves pages from a static shell, which nonces
  cannot work with.
- **Every API route** checks the session, the user's active flag and permissions; state-changing
  requests must come from the app's own origin and count against a per-user limit.
- **Rate limits** (Postgres-backed, shared by all server instances): sign-in 10 per 5 min per IP
  and per email; reset emails 5 per 15 min; own password change 5 per 15 min; user and role
  administration 30 per 5 min; uploads 60 per 10 min; exports 30 per 5 min; sales 300, purchases
  120 and stock adjustments 60 per 5 min; and at most 600 changes of any kind per user per 5 min.
- **Database**: row level security is on for every table with no policies, so Supabase's public
  REST API cannot read or write anything; the app talks to Postgres only from the server.
- **Uploads**: resized in the browser, uploaded with single-use signed URLs to server-chosen
  paths, then checked on the server by size, type and the file's first bytes before use.
