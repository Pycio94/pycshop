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
pnpm test:unit           # Node unit tests (Vitest)
pnpm test:integration    # Real workerd + local D1 tests (@cloudflare/vitest-plugin)
pnpm test:e2e            # Playwright E2E tests against built preview server
pnpm cf:typegen          # Generate .astro and .cloudflare types (astro sync)
pnpm db:migrate:local    # Apply D1 SQL migrations locally (starting in M5)
pnpm db:seed             # Seed local dev database (starting in M5)
pnpm sync:catalog        # Sync Sanity catalog into D1 (starting in M5)
```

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
