# pycshop

Portfolio of 3D prints with a minimalist, drop-based online store built on Astro, Preact, Tailwind CSS v4, and Cloudflare Workers + D1.

Source of truth: [`SPEC.md`](./SPEC.md) and [`PLAN.md`](./PLAN.md).

## Prerequisites

- Node.js `>= 24.0.0` (tested on `v24.20.0`)
- pnpm `>= 12.0.0` (`npm install -g pnpm` or `corepack enable`)

## Standard Commands (`SPEC.md` §6.7)

```bash
pnpm install             # Install dependencies (enforces minimumReleaseAge: 1440)
pnpm dev                 # Local Astro + workerd dev server
pnpm build               # Static prerender + Worker bundle
pnpm preview             # Local preview against built Worker & assets
pnpm check               # ESLint, Prettier check, astro check, unit + Workers tests
pnpm check:contrast      # Verify WCAG 2.1 AA token contrast pairs & font budget
pnpm check:budgets       # Enforce SPEC.md §§2.4 & 2.6 bundle & transfer budgets (after build)
pnpm test:unit           # Node unit tests (Vitest)
pnpm test:integration    # Real workerd + local D1 tests (@cloudflare/vitest-plugin)
pnpm test:e2e            # Playwright E2E tests against built preview server
pnpm test:load           # 100-VU concurrent drop-opening load test + I1–I4 & quota check
pnpm cf:typegen          # Generate .astro and .cloudflare types (astro sync)
pnpm db:migrate:local    # Apply D1 SQL migrations locally (starting in M5)
pnpm db:seed             # Seed local dev database (starting in M5)
pnpm sync:catalog        # Sync Sanity catalog into D1 (starting in M5)
pnpm db:export           # Export local or remote D1 database to SQL
pnpm backup:drill        # Timed local backup -> encrypt -> decrypt -> scratch restore drill
```

Operations, encrypted backups, disaster recovery, and drop-day procedures: [`RUNBOOK.md`](./RUNBOOK.md).
Creating, previewing, publishing, and archiving drops in Sanity Studio: [`docs/DROP-MANAGEMENT-GUIDE.md`](./docs/DROP-MANAGEMENT-GUIDE.md).

## Local Secrets

Copy `.dev.vars.example` to `.dev.vars` (never commit `.dev.vars`).

## Owner Cloud Setup Checklist (Finish M0 Staging Deploy)

1. Create a private GitHub repository and push `main`.
2. Log in to Cloudflare CLI locally:
   ```bash
   pnpm exec cf auth login
   ```
3. Create the staging D1 database:
   ```bash
   pnpm exec cf d1 create --name pycshop-staging --jurisdiction eu --read-replication-mode disabled
   ```
4. Add repository secrets in GitHub (`Settings -> Secrets and variables -> Actions`):
   - `CLOUDFLARE_API_TOKEN` (scoped to Workers Scripts edit + D1 edit)
   - `CLOUDFLARE_ACCOUNT_ID`
   - Optional `STAGING_URL` repository variable for the post-deploy smoke test (e.g. `https://pycshop-staging.<subdomain>.workers.dev`).
5. Trigger or push to `main` to run `deploy-staging` and verify `GET /` and `GET /api/health` on staging.

## Sanity CMS Setup (M2)

- Local and CI builds automatically fall back to validated Appendix C demo fixtures when `SANITY_PROJECT_ID` is unset.
- Studio schemas and deployment instructions live in [`studio/README.md`](./studio/README.md).
- To connect a live Sanity project to staging:
  1. Add `SANITY_PROJECT_ID` and `SANITY_DATASET` (`production`) as GitHub Actions variables, and `SANITY_READ_TOKEN` (Viewer token for staging drafts) as a GitHub Actions secret.
  2. Configure the Sanity webhook in `studio/README.md` to dispatch `sanity-change` to GitHub.
  3. Optionally seed Appendix C documents with `SANITY_PROJECT_ID=... SANITY_WRITE_TOKEN=... node --experimental-strip-types scripts/seed-sanity.ts` (then upload 2000+ px photos in Studio).

## Stripe Payments Setup (G1 / M12)

- Local and staging environments automatically fall back to `FakePaymentProvider` when `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are unset.
- **Production fails closed** unless `STRIPE_SECRET_KEY` (`sk_live_...`) and `STRIPE_WEBHOOK_SECRET` (`whsec_...`) are set as Worker secrets. **Staging refuses `sk_live_` keys.**
- To test Stripe sandbox on staging:
  1. Enable **Card** (incl. Apple Pay / Google Pay), **BLIK**, and **Przelewy24** in the Stripe Dashboard (test mode).
  2. Create a webhook endpoint pointing to `https://pycshop-staging.<subdomain>.workers.dev/api/v1/webhooks/payments` subscribed to:
     - `checkout.session.completed`
     - `checkout.session.async_payment_succeeded`
     - `checkout.session.async_payment_failed`
     - `checkout.session.expired`
     - `charge.refunded`
  3. Set `STRIPE_SECRET_KEY` (`sk_test_...`) and `STRIPE_WEBHOOK_SECRET` (`whsec_...`) as staging Worker secrets.

## InPost Geowidget Setup (G2 / M13)

- Without `PUBLIC_INPOST_GEOWIDGET_ID`, `/kasa` still works with manual Paczkomat code entry and quick-pick fallback presets.
- To enable the live **InPost Geowidget v5** map picker on `/kasa`:
  1. Generate a free domain-scoped public Geowidget token in InPost **Manager Paczek → My Account → API → Geowidget**.
  2. Set `PUBLIC_INPOST_GEOWIDGET_ID` as a build-time variable in GitHub Actions (and locally in `.dev.vars` if testing).
