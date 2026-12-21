# pycshop — Operations, Backup & Drop-Day Runbook

Operational guide covering encrypted D1 backups, disaster recovery, uptime/business alerts, break-glass admin access, and drop-day procedures (`SPEC.md` §§6.4–6.6).

---

## 1. One-Time Backup Key Setup (`age`)

Nightly backups (`.github/workflows/nightly-backup.yml`, runs daily at `02:30 UTC`) encrypt the SQL dump using **`age`** before uploading the `.sql.age` artifact (`60`-day retention). Plaintext SQL is deleted immediately after encryption.

1. Generate a keypair on your personal machine:
   ```bash
   age-keygen -o pycshop-backup.key
   ```
2. Copy **only** the public key line (`age1...`) and save it as a GitHub Actions Secret:
   - `Settings → Secrets and variables → Actions → New repository secret`
   - Name: `BACKUP_AGE_PUBLIC_KEY`
   - Value: `age1...`
3. Store `pycshop-backup.key` **offline** (password manager + encrypted USB backup). **Never commit the private key or upload it to GitHub/Cloudflare.**

> Optional future offload (`[V19]`): Cloudflare R2 Free includes `10 GB-month`, `1M` Class A ops/mo, `10M` Class B ops/mo, and `$0` egress if you later want backups stored outside GitHub artifacts.

---

## 2. Pre-Migration & On-Demand Backups

Always run a manual encrypted backup before applying a destructive or schema-rebuilding migration to production:

1. Open GitHub → **Actions → Nightly Encrypted D1 Backup → Run workflow**.
2. Choose `target: staging` (or `production` once created in `M19`).
3. Wait for green status and verify the `d1-backup-<target>-<run_id>` artifact appears (only `.sql.age`, never `.sql`).

---

## 3. Database Recovery Procedures (`RPO <= 24h`, `RTO <= 2h`)

### Option A — Fast Point-in-Time Restore (`< 7` days, D1 Time Travel)

```bash
# Check available bookmark / timestamp
pnpm exec cf d1 time-travel info <database-id> -m production

# Restore to a clean timestamp (or bookmark)
pnpm exec cf d1 time-travel restore <database-id> -m production --timestamp "<ISO-8601-UTC>"

# Immediately verify inventory invariants I1-I4
pnpm check:invariants -- --remote --mode production --db-id <database-id>
```

### Option B — Full Restore from Encrypted `.sql.age` Artifact

1. Download the `d1-backup-<target>-<run_id>` artifact from GitHub Actions and unzip it.
2. Decrypt locally using your offline private key:
   ```bash
   age -d -i pycshop-backup.key -o restore.sql pycshop-d1-*.sql.age
   ```
3. Restore into a **scratch/new** D1 database first (never overwrite the live DB blind):
   ```bash
   pnpm exec cf d1 query <scratch-db-id> -m production --file restore.sql
   ```
4. Verify foreign keys and inventory invariants:
   ```bash
   pnpm check:invariants -- --remote --mode production --db-id <scratch-db-id>
   ```
5. Switch binding only after parity is verified, then **delete the local plaintext `restore.sql` immediately**.

### Latest Timed Restore Drill (`M16`, `2026-12-21`)

Executed via `pnpm backup:drill` ([scripts/backup-restore-drill.ts](./scripts/backup-restore-drill.ts)):

| Metric                                 | Result                                                | Target                             |
| -------------------------------------- | ----------------------------------------------------- | ---------------------------------- |
| Encryption mode (local cross-platform) | `webcrypto-rsa-oaep-aes-gcm` (`age` used in Linux CI) | Authenticated encryption           |
| Tables / rows restored                 | `14` tables, `26` rows                                | Exact 1:1 parity                   |
| Plaintext → encrypted size             | `14,455` B → `19,759` B                               | Zero plaintext `CREATE TABLE` leak |
| End-to-end drill time                  | **`121 ms`**                                          | RTO `<= 7,200,000 ms` (`2 h`)      |
| `PRAGMA foreign_key_check`             | **OK (`0` violations)**                               | `0`                                |
| Inventory invariants `I1`–`I4`         | **OK (`0` violations)**                               | `0`                                |

---

## 4. Monthly Sanity Content Export

Run once a month (and before major CMS schema refactors):

```bash
cd studio
pnpm exec sanity dataset export production ../sanity-backup-$(date +%Y-%m).tar.gz
```

Store the archive alongside your offline backups. (Remember: the live shop never depends on Sanity at runtime.)

---

## 5. Uptime Monitoring & Owner Alerts (`[V15]`)

### External Uptime Monitor — UptimeRobot Free (`0 PLN/mo`, commercial use OK)

Create **2 monitors** (5-minute interval, email + UptimeRobot mobile app push alerts):

1. **Storefront:** HTTPS `GET https://<your-domain>/` (expect `200`).
2. **Health & D1:** Keyword monitor `GET https://<your-domain>/api/health` expecting `"ok":true`.

### Secondary Non-Email Phone Push Webhook

Set `OWNER_ALERT_WEBHOOK_URL` as an encrypted Worker secret (and optionally GitHub Actions secret for backup-failure alerts). Examples: a private Discord webhook, Slack incoming webhook, or `https://ntfy.sh/<random-unguessable-topic>`.

### Built-In Automated Alerts (`src/worker/scheduled.ts`)

| Alert                | Trigger                                                         | Channels                 |
| -------------------- | --------------------------------------------------------------- | ------------------------ |
| `refund_required`    | Late payment succeeded with stock exhausted                     | Email outbox + audit     |
| `reconcile_mismatch` | Daily `03:00 UTC` `I1`–`I4` violation                           | Sentry + webhook + email |
| `outbox dead-letter` | Email failed 4 retry attempts (`1m → 5m → 30m`)                 | Sentry + webhook + email |
| `hold_expiry_spike`  | Every 15 min: `>= 10` holds in last 60 min and `>= 70%` expired | Sentry + webhook + email |
| `free_tier_usage`    | Weekly Monday `03:00 UTC`: `>= 70%` of daily/monthly Resend cap | Sentry + webhook + email |

### Test Your Alert Channel (1-Click)

1. Open `/admin` → **Alerty operacyjne** → click **„Wyślij testowy alert”**.
2. Confirm the notification arrives on your phone/Sentry/email and check `/admin/audit` for `admin.test_alert`.

---

## 6. Break-Glass Admin Access Recovery

If you are locked out of `/admin` (for example, changed email or misconfigured Cloudflare Access policy):

1. Log in to **Cloudflare Dashboard → Zero Trust → Access → Applications** using your Cloudflare account (protected by MFA).
2. Open the `pycshop-admin` application → **Policies**.
3. Update the allowed email list to include your current recovery email (do **not** delete the policy or expose `/admin` publicly).
4. Verify `ADMIN_EMAILS` in Worker vars matches the same email address.
5. Re-authenticate via One-Time PIN or Google IdP, verify `/admin`, and log any manual incident action in your post-mortem notes.

---

## 7. Drop-Day Checklist & Incident Response

| When            | Action                                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **T - 7 days**  | Content freeze. Verify staging matches intended drop. Run `pnpm backup:drill` if DB changed.                                              |
| **T - 3 days**  | Optional teaser to waitlist. Confirm packaging supplies & physical stock match `edition_size`.                                            |
| **T - 1 day**   | Preview on a real phone. Verify email DNS (SPF/DKIM/DMARC). Check waitlist count vs Resend `100/day` cap. Confirm no deploys scheduled.   |
| **T - 1 hour**  | Publish in Sanity (countdown live). Run production smoke test. Open `/admin`, Sentry, and UptimeRobot on your phone.                      |
| **T zero**      | Server clock opens sales automatically (no deploy). Watch live stock and error feed.                                                      |
| **During drop** | If anything looks wrong: **pause sales first in `/admin/stock`**, investigate second.                                                     |
| **After close** | Confirm state is `closed`. Run `pnpm check:invariants -- --remote --mode production`. Pack & ship using `/admin/orders/[id]` copy blocks. |
| **T + 1 day**   | Write short post-mortem notes (what broke, what was slow, what to automate).                                                              |

| Symptom                     | First Action                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------- |
| Suspected oversell          | Pause sales immediately, run `check-invariants`, inspect `/admin/orders`                            |
| Wrong price published       | Pause sales, fix via manual override with written reason (audit-logged)                             |
| Site error after deploy     | Roll back Worker deployment in Cloudflare Dashboard / `cf deploy`, then investigate                 |
| Email provider failing      | Outbox retries automatically (`1m → 5m → 30m`); inspect dead-letter alerts                          |
| Free daily Worker quota hit | Upgrade to Workers Paid (`$5/mo` base + usage, takes minutes), then inspect traffic                 |
| Backup job failed           | Check GitHub Actions logs, verify `CLOUDFLARE_API_TOKEN` & `BACKUP_AGE_PUBLIC_KEY`, re-run manually |
| Locked out of `/admin`      | Follow Section 6 (Break-Glass Admin Access Recovery)                                                |
