# Operations runbook

For whoever looks after the live system: monitoring, logs, backups, restore and what to do when
something goes wrong. Deployment and releases are in [DEPLOYMENT.md](DEPLOYMENT.md).

## 1. Monitoring

### Uptime
Point an uptime monitor (UptimeRobot, Better Stack, Vercel's own checks…) at
`GET https://<domain>/api/health`, every 1–5 minutes, alerting the developer and the owner.

| Answer | Meaning |
|---|---|
| `200 {"data":{"status":"ok","database":"ok","latencyMs":12}}` | App and database are up. A `latencyMs` that stays above ~200 means the database is overloaded or in another region. |
| `503 SERVICE_UNAVAILABLE` | The app runs but cannot reach the database (Supabase down, paused, or out of connections). |
| No answer / Vercel error page | The app itself is down: check Vercel status and the last deployment. |

The endpoint is public by design and reveals nothing but up/down.

### Logs
Vercel → Project → **Logs**. Every server log line is one JSON object:

```json
{"level":"error","time":"2026-12-09T08:15:02.120Z","event":"api.error","requestId":"bom1::iad1::k2x7c-…","status":500,"code":"INTERNAL_ERROR","method":"POST","path":"/api/sales","userId":"…","error":{"name":"Error","message":"…","stack":"…"}}
```

| Event | Level | What it means |
|---|---|---|
| `api.error` | error | An API request failed on the server (5xx). Has the request id, user, path and the exception. |
| `request.error` | error | A page, Server Action or the proxy failed. Has the `digest` shown to the user. |
| `api.rate_limited` | warn | Someone hit a rate limit. Many in a row from one user or IP: a script, a stuck device or a password-guessing attempt. |
| `storage.error`, `storage.delete_failed` | error | Supabase Storage failed. Files that could not be deleted are retried by the daily clean-up job. |
| `inventory.ledger_mismatch` | error | The stock check found a level that doesn't equal its ledger. See §4. |
| `auth.reset_email_failed` | error | The reset email could not be sent (usually SMTP settings). |
| `users.auth_ban_failed` | warn | A deactivated user could not be banned at Supabase. They are still blocked by the app. |
| `db.not_using_pooler` | warn | `DATABASE_URL` is not the transaction pooler. Fix the variable. |
| `cron.file_cleanup` | info | Daily clean-up result (checked / deleted / still in use). |
| `server.start` | info | A server instance started (region, commit). |

Secrets are redacted before writing (passwords, tokens, keys, cookies, passwords inside URLs).
Vercel keeps logs for a limited time (about 1 day on Hobby, longer on Pro); add a **log drain**
(Vercel → Settings → Log Drains, e.g. to Better Stack or Axiom) to keep them longer and get alerts
on `"level":"error"`.

### From a user's complaint to the log line
- An API error message in the app ends with a **request id**; it is also in the response header
  `x-request-id`. Search the logs for it. The same id is stored on the audit rows written by that
  request (`audit_log.request_id`, visible in Supabase → Table Editor).
- A page that failed shows **"give them this reference: 1234567890"**. Search the logs for that
  `digest`.

### Optional: Sentry
Not installed. If error alerting with grouping and release tracking is wanted, add Sentry's
Next.js SDK (`@sentry/nextjs`) through its wizard and call it from `src/instrumentation.ts`
(`onRequestError`) and `src/lib/logger.ts`. It needs the owner's approval: it sends error data,
which can contain product or customer names, to a third party.

## 2. Backups

The database holds everything that matters. Product photos and the logo are in Supabase Storage
and are **not** part of database backups (they can be re-uploaded if lost).

| Layer | What | Where | Retention |
|---|---|---|---|
| 1. Supabase daily backups | Whole database, automatic | Supabase (Pro plan) | 7 days (Pro) |
| 2. Point-in-time recovery (optional add-on) | Restore to any second | Supabase | As purchased |
| 3. **Off-site logical backup** (do this yourself) | `supabase db dump` files | Owner's Google Drive / external disk | At least 3 months: weekly for a month, then monthly |

Layer 3 protects against losing the Supabase account or project itself, and is the only copy you
can hold in your hand. Take one **weekly**, and **before every release with a migration**.

### Taking an off-site backup
Needs the Supabase CLI (`npx supabase`, already a dev dependency) and Docker running (the CLI runs
`pg_dump` in a container). Use the **session pooler or direct** connection string (port 5432).

```bash
export DB="postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"
D=backup-$(date +%Y-%m-%d) && mkdir -p "$D"
npx supabase db dump --db-url "$DB" -f "$D/roles.sql" --role-only
npx supabase db dump --db-url "$DB" -f "$D/schema.sql"
npx supabase db dump --db-url "$DB" -f "$D/data.sql" --use-copy --data-only
tar czf "$D.tar.gz" "$D" && rm -r "$D"
```

The archive contains every customer, sale and price: store it encrypted (e.g. a password-protected
archive or an encrypted drive) and only where the owner controls access.

## 3. Restore

**Decide first what you are restoring and why.** Restoring an older backup over the live database
throws away every sale since the backup. For a single wrong document, use the app's own
corrections (void, return, adjustment) instead; the audit log shows who did what.

### A. Supabase backup (whole project, most common)
Supabase Dashboard → Database → **Backups** → choose the day (or a time, with PITR) → Restore.
The project is unavailable for a few minutes and comes back with the data of that moment. Then:
check `/api/health`, sign in, check the last sales in **Sales**, and tell staff to re-enter
anything recorded after the backup time.

### B. Off-site backup into a new project (account lost, region move)
1. Create a new Supabase project (DEPLOYMENT.md §2, steps 1–7).
2. Restore (needs `psql`, from the PostgreSQL client tools):
   ```bash
   export NEW_DB="postgresql://postgres.<new-ref>:<password>@…:5432/postgres"
   psql --single-transaction --variable ON_ERROR_STOP=1 \
     --file backup-YYYY-MM-DD/roles.sql \
     --file backup-YYYY-MM-DD/schema.sql \
     --command 'SET session_replication_role = replica' \
     --file backup-YYYY-MM-DD/data.sql \
     --dbname "$NEW_DB"
   ```
   `session_replication_role = replica` lets the data load in any order; the append-only
   guards are not needed during a restore and are back on for the next connection.
3. `npm run db:deploy` against the new project: it should say there is nothing to apply (the
   migration history came with the data). Then `npm run db:seed` to recreate the storage bucket.
4. Point Vercel's variables at the new project (DEPLOYMENT.md §4) and redeploy.
5. Check: sign-in works for the owner and one staff member (logins live in Supabase's `auth`
   schema and are linked to profiles by id); the stock ledger check (§4) answers `"ok": true`;
   and the customer and supplier balances look right.

### Restore drill
Do restore B into a throw-away Supabase project **once before going live and then every
6 months**. A backup that has never been restored is a hope, not a backup. Delete the drill
project afterwards (it contains real customer data).

## 4. Incidents

| Symptom | Likely cause | What to do |
|---|---|---|
| Everyone gets "The database is busy or unreachable" (503) | Supabase outage, project paused, or connections exhausted | Check status.supabase.com and the Supabase dashboard (paused? CPU/connections graphs). Confirm `DATABASE_URL` uses port 6543. Nothing was saved by the failed requests; staff can retry. |
| One user keeps getting "Too many attempts" (429) | A stuck device or script, or repeated wrong passwords | Look for `api.rate_limited` with their user id or IP. Limits reset by themselves within 5–15 minutes. If it is a password-guessing attempt on a staff email, ask the owner to change that password. |
| A staff member left or a device was stolen | | Users → deactivate the user. Every request from their sessions is refused at once. |
| The owner is locked out (forgot password, email gone) | | Another owner can reset it in Users. If there is no other owner: Supabase Dashboard → Authentication → Users → the owner → send a recovery email or set a password. |
| Stock figures look wrong, or `inventory.ledger_mismatch` in the logs | A bug or a manual database edit | Signed in as the owner, open `https://<domain>/api/inventory/health`: it compares every stock level with its ledger and lists the products that differ (`"ok": true` when all agree). Do not "fix" levels by hand in the database: send the list to the developer; correct with a stock adjustment once the cause is known. |
| A secret leaked (secret key, database password, CRON_SECRET) | | Rotate it: Supabase → API Keys (create a new secret key, delete the old one) or Database → reset password; update Vercel's variables; redeploy. |
| Reset emails don't arrive | Built-in mailer limits or SMTP settings | Check `auth.reset_email_failed` in the logs and Supabase → Auth → Emails → SMTP. Meanwhile the owner can set a password in Users. |

## 5. Routine maintenance

| When | What |
|---|---|
| Daily (automatic) | Image clean-up job (`/api/cron/file-cleanup`). Old rate-limit counters are removed automatically. |
| Weekly | Off-site backup (§2). Glance at logs for `"level":"error"`. |
| Monthly | Supabase → Reports: database size and CPU. The audit log grows with use (roughly 1 KB per recorded action); it is never deleted by the app because it is the shop's record. |
| Every 6 months | Restore drill (§3). Review who has which role (Users) and remove people who left. |
| Before each release with a migration | On-demand backup, then `npm run db:deploy` (DEPLOYMENT.md §6). |

## 6. Performance baseline

Measured on the integration database with generated volume (20,000 products, 40,000 sales with
200,000 sale lines and stock movements, 500 customers, 5,000 account payments; Postgres 17,
2026-12-09). Times are per service call, database on the same machine; add network latency to the
database (a few ms in the same region) per query in production.

| Screen | Time |
|---|---|
| Product list (any page), product search, POS product lookup | 17–75 ms |
| Sales list | ~25 ms |
| Stock levels, movements, receivables, customer account | 7–45 ms |
| Dashboard sales insights | ~40 ms |
| Reports for 30 days | 5–150 ms |
| Reports for 365 days (sales by product/category/brand, stock valuation and movement) | 200–400 ms |

Every hot query was checked with `EXPLAIN ANALYZE`. Two indexes were added (account and supplier
payments by business date), and the sales list now counts lines and returns only for the rows on
the page. The heaviest reports read every sale line or stock movement in the period by design;
they stay well under a second at this volume, which is several years of a busy shop.
