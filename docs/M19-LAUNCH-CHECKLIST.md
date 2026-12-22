# M19 — Production Launch Checklist (`pyclab.pl`)

This checklist covers every owner action required to promote **`pyclab`** (`https://pyclab.pl`) from staging to live production on a `0 PLN/month` fixed stack (domain renewal excluded).

> **Keep internal identifiers untouched:** Repository (`Pycio94/pycshop`), staging Worker (`pycshop-staging`), and staging D1 UUID (`f28b8211-bd91-400e-bb4e-d2a76c58beda`) stay as-is. Production uses Worker **`pyclab`** and D1 **`pyclab-prod`**.

---

## 1. Domain & Email (`pyclab.pl`)

- [x] Domain **`pyclab.pl`** registered at VH.pl (expires `21-12-2027`).
- [x] Nameservers switched at VH.pl to Cloudflare (`sid.ns.cloudflare.com`, `treasure.ns.cloudflare.com`).
- [x] Confirm **`pyclab.pl`** shows **Active** in Cloudflare Dashboard.
- [x] Cloudflare SSL/TLS settings:
  - Encryption mode: **Full (strict)**.
  - **Always Use HTTPS**: ON.
  - **Minimum TLS Version**: `1.2`.
- [x] Enable **Cloudflare Email Routing** (Free) in `pyclab.pl` → Email → Email Routing:
  - Create custom address **`kontakt@pyclab.pl`** forwarding to your private inbox.
  - Confirm verification link in your inbox.
- [x] Add **`pyclab.pl`** in **Resend** (Free `100/day`, `3,000/mo`):
  - Add the exact **SPF**, **DKIM**, and **DMARC** (`v=DMARC1; p=none; rua=mailto:kontakt@pyclab.pl`) DNS records in Cloudflare (**DNS only** / grey cloud).
  - Wait until Resend shows **Verified**.
  - Set `EMAIL_FROM` to `pyclab <noreply@pyclab.pl>` (or `pyclab <kontakt@pyclab.pl>`).
  - Create a **Sending access**-only API key for production.
  - [ ] Send one test email to Gmail + another client (e.g. WP/Onet) and verify Inbox placement (not Spam).

---

## 2. Production Cloudflare Resources

- [x] Create EU production D1 database:
  - Name: **`pyclab-prod`**
  - Location hint: **Western Europe (WEUR)** / EU.
  - Copy the generated **Database ID (UUID)** into GitHub `production` variable **`PROD_D1_DATABASE_ID`**.
- [x] Attach custom domains to Worker **`pyclab`** (after first deploy creates the Worker):
  - `pyclab.pl`
  - Optional redirect `www.pyclab.pl` → `https://pyclab.pl` (Cloudflare Redirect Rule, 301).
- [x] Create **Cloudflare Access** application protecting admin routes:
  - Application domain/paths: `pyclab.pl/admin/*` and `pyclab.pl/api/admin/*`.
  - Policy: Allow only owner email address(es).
  - Identity provider: One-time PIN or Google/GitHub with MFA enforced.
  - Session duration: `12h`–`24h`.
  - Copy **`ACCESS_TEAM_DOMAIN`** (`https://<team>.cloudflareaccess.com`) and **`ACCESS_AUD`**.
- [x] Create **Cloudflare Turnstile** widget (Managed mode):
  - Hostname: `pyclab.pl`.
  - Save **Site Key** into GitHub `production` variable **`PUBLIC_TURNSTILE_SITE_KEY`** and **Secret Key** into Worker secret **`TURNSTILE_SECRET_KEY`**.
- [ ] Cloudflare edge security:
  - Managed WAF rules ON (Free tier default).
  - Test Bot Fight Mode carefully (turn off if it interferes with Stripe webhooks or API calls).
  - Add 1 WAF Rate Limiting rule on `pyclab.pl/api/*`.

---

## 3. External Live Integrations

- [x] **InPost Geowidget v5** (`manager.paczkomaty.pl`):
  - Create/add production domain **`pyclab.pl`** to Geowidget token.
  - Save public token into GitHub `production` variable **`PUBLIC_INPOST_GEOWIDGET_ID`**.
- [ ] **Stripe Poland (Live Mode)**:
  - Complete business verification (JDG / VAT) and bank payout setup.
  - Enable payment methods in Dashboard: **Card** (Apple Pay / Google Pay), **BLIK**, **Przelewy24**.
  - Disable automatic Stripe customer receipt emails (handled by shop email + manual inFakt).
  - Create live webhook endpoint: **`https://pyclab.pl/api/v1/webhooks/payments`**
    - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`.
  - Save live `STRIPE_SECRET_KEY` (`sk_live_...`) and `STRIPE_WEBHOOK_SECRET` (`whsec_...`).
- [x] **Backup Encryption Key (`age`)**:
  - Generate offline on your PC (never commit): `age-keygen -o pyclab-backup.key`
  - Store `pyclab-backup.key` safely offline (password manager / encrypted USB).
  - Copy the **public key** (`age1...`) into GitHub secret **`BACKUP_AGE_PUBLIC_KEY`**.
- [x] **UptimeRobot Free**:
  - Monitor 1: `https://pyclab.pl/` (HTTP 200, 5-min).
  - Monitor 2: `https://pyclab.pl/api/health` (Keyword `"ok":true`, 5-min).
  - Alerts: email + mobile push.
- [ ] **Sentry (EU Germany, Free Developer)**:
  - Reuse or create production DSN (`*.ingest.de.sentry.io`) and set `SENTRY_DSN`.

---

## 4. Legal & JDG Details (`src/i18n/legal-pl.ts`)

- [x] Replace every **`[UZUPEŁNIJ: ...]`** placeholder in [`src/i18n/legal-pl.ts`](../src/i18n/legal-pl.ts):
  - Full JDG legal name & owner name
  - Registered address & returns address (or InPost return code note)
  - `NIP` (and optional `REGON`)
  - Final email (`kontakt@pyclab.pl`)
  - Commercial license notes for any third-party 3D models (if applicable)
- [ ] Have accountant / lawyer review `/regulamin`, `/polityka-prywatnosci`, `/cookies`, and `/dostawa-i-zwroty` before opening paid orders.

---

## 5. GitHub `production` Environment & Cloudflare Worker Secrets

### GitHub Repository → Settings → Environments → `production`

_Recommended:_ Enable **Required reviewers** (yourself) on the `production` environment.

| Type     | Name                         | Value / Notes                                                                                                                  |
| -------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Variable | `PROD_URL`                   | `https://pyclab.pl`                                                                                                            |
| Variable | `PROD_D1_DATABASE_ID`        | UUID of EU D1 `pyclab-prod`                                                                                                    |
| Variable | `SANITY_PROJECT_ID`          | `wbbjqt44`                                                                                                                     |
| Variable | `SANITY_DATASET`             | `production`                                                                                                                   |
| Variable | `PUBLIC_INPOST_GEOWIDGET_ID` | Production Geowidget token for `pyclab.pl`                                                                                     |
| Variable | `PUBLIC_TURNSTILE_SITE_KEY`  | Production Turnstile **Site Key** (public) for `pyclab.pl`                                                                     |
| Variable | `PUBLIC_DIRECT_CONTACT_MODE` | Optional (`'1'` default in workflow = built-in inquiry modal + pre-filled `mailto:` mode; set `'0'` when enabling Stripe Live) |
| Variable | `PUBLIC_CONTACT_EMAIL`       | Optional (defaults to `kontakt@pyclab.pl`)                                                                                     |
| Secret   | `CLOUDFLARE_API_TOKEN`       | Account token: Workers Scripts Edit + D1 Edit                                                                                  |
| Secret   | `CLOUDFLARE_ACCOUNT_ID`      | Cloudflare account ID                                                                                                          |
| Secret   | `BACKUP_AGE_PUBLIC_KEY`      | Public key (`age1...`) from offline `age-keygen`                                                                               |
| Secret   | `OWNER_ALERT_WEBHOOK_URL`    | Optional Discord/ntfy/phone webhook for failed deploys/backups                                                                 |

_(Note: Do **NOT** add `SANITY_READ_TOKEN` to `production` — production builds strictly read published Sanity content.)_

### Cloudflare Worker `pyclab` Runtime Vars & Secrets

Set via Cloudflare Dashboard (Worker `pyclab` → Settings → Runtime variables and secrets) or `wrangler secret put`:

> **Important:** In Cloudflare Dashboard, mark **all** dashboard-added Worker variables (even non-sensitive URLs/emails) with the **`Secret`** checkbox. `cf deploy --force` preserves Secrets across deployments, whereas non-secret Text variables not declared in `cloudflare.config.ts` get overwritten on deploy.

| Type   | Name                      | Value / Notes                                                  |
| ------ | ------------------------- | -------------------------------------------------------------- |
| Var    | `SITE_URL`                | `https://pyclab.pl`                                            |
| Var    | `EMAIL_FROM`              | `pyclab <noreply@pyclab.pl>`                                   |
| Var    | `SUPPORT_EMAIL`           | `kontakt@pyclab.pl`                                            |
| Var    | `OWNER_ALERT_EMAIL`       | Your private alert email                                       |
| Var    | `ACCESS_TEAM_DOMAIN`      | `https://<team>.cloudflareaccess.com`                          |
| Var    | `ACCESS_AUD`              | Audience tag from Access app                                   |
| Var    | `ADMIN_EMAILS`            | Your owner email (lowercase)                                   |
| Var    | `SENTRY_DSN`              | EU Sentry DSN                                                  |
| Secret | `SESSION_HMAC_SECRET`     | Random `>= 32` chars (`openssl rand -base64 36`)               |
| Secret | `IP_HMAC_SECRET`          | **Different** random `>= 32` chars (`!== SESSION_HMAC_SECRET`) |
| Secret | `TURNSTILE_SECRET_KEY`    | Production Turnstile secret                                    |
| Secret | `RESEND_API_KEY`          | Production Resend sending-only key                             |
| Secret | `STRIPE_SECRET_KEY`       | Live key (`sk_live_...`)                                       |
| Secret | `STRIPE_WEBHOOK_SECRET`   | Live webhook secret (`whsec_...`)                              |
| Secret | `OWNER_ALERT_WEBHOOK_URL` | Secondary non-email alert webhook                              |

---

## 6. First Deploy, Smoke Tests & Soft Launch

- [ ] Complete pre-launch manual checks:
  - [`docs/M17-QA-CHECKLIST.md`](./M17-QA-CHECKLIST.md) (NVDA / VoiceOver / Android phone).
  - [`docs/M18-DRESS-REHEARSAL.md`](./M18-DRESS-REHEARSAL.md) (5–10 friends on staging with Sandbox payments).
- [x] Run **GitHub Actions → `Promote to Production`** with `confirm = PROMOTE`.
  - This creates/fast-forwards the `production` branch and triggers **`Deploy Production`**.
- [x] Confirm `Deploy Production` is green end-to-end:
  - Pre-migration backup skipped only on initial empty DB (runs automatically on every subsequent deploy).
  - `pnpm build` + `pnpm check:budgets` pass.
  - D1 migrations applied & published Sanity catalog synced to `pyclab-prod`.
  - Smoke test passes: `/`, `/api/health` (`"ok":true`), `/robots.txt` (`Allow: /` + `Sitemap:`), `/admin` (non-200), `pnpm check:invariants`.
- [x] Attach `pyclab.pl` custom domain to Worker `pyclab` if not already bound, and verify SecurityHeaders.com scan scores **A**.
- [x] Open **`https://pyclab.pl/admin`** through Cloudflare Access and click **„Wyślij testowy alert”** — confirm alert arrives on email + webhook.
- [x] Verify live hand-to-hand inquiry modal (`POST /api/v1/inquiries` via Resend) and pre-filled `kontakt@pyclab.pl` `mailto:` shortcut on desktop and mobile (`2026-12-22`).
- [ ] Run one manual **GitHub Actions → `Nightly Encrypted D1 Backup`** targeting `production` and verify the `.sql.age` artifact uploads cleanly.
- [ ] Soft-launch in **portfolio + waitlist mode** (`none` or `upcoming`), test waitlist double opt-in & unsubscribe end-to-end.
- [ ] Execute one real `1–5 zł` live test purchase (or first real drop order), verify Stripe webhook, confirmation email, `/admin` view, and refund flow if test order.

---

## 7. Week 1 Hardening & Drop #01 Retrospective

- [ ] After **7 clean days** on `https://pyclab.pl`, raise `HSTS_RAMP_HEADER` in `src/lib/security/csp.ts` from `max-age=300` to `max-age=31536000` (and confirm SecurityHeaders.com upgrades to **A+**).
- [ ] After clean DMARC reports, tighten DMARC from `p=none` toward `p=quarantine`.
- [ ] On **`T+1d`** after Drop #01:
  - Run `pnpm check:invariants -- --remote --mode production --db-id <PROD_D1_DATABASE_ID>`.
  - Export/fulfil all orders via InPost Manager Paczek / Mobile.
  - Append retrospective notes below and to `SPEC.md`:
    - _Date:_
    - _Orders / Revenue / Units sold:_
    - _What went well:_
    - _What broke or felt slow:_
    - _Follow-up tasks:_
