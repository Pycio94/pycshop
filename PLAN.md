# pycshop: Spec-Driven Development (SDD) Implementation Plan

> Derived strictly from [SPEC.md](file:///e:/Workspace/pycshop/SPEC.md) (Draft v0.1). Every architectural decision (`D#`), invariant (`I#`), volatile fact (`[V#]`), file path, and acceptance gate traces back to `SPEC.md`.

| Field | Value |
| --- | --- |
| Source of truth | [SPEC.md](file:///e:/Workspace/pycshop/SPEC.md) (Draft v0.1, 2026-12-16) |
| Target workspace | `e:\Workspace\pycshop` |
| Status | `M0–M19` Done (live at `https://pyclab.pl` in hand-to-hand direct-contact mode; Stripe Live deferred) |
| Current milestone | Post-launch operations (Drop #01 live; HSTS ramp & Stripe Live deferred) |
| Methodology | Spec-Driven Development (SDD): one milestone per cycle, spec-first conflict resolution |
| Site language | Polish (`src/i18n/pl.ts`); code, identifiers, CMS field names, and docs in English |

---

## 1. SDD Governance & Workflow Loop

Work proceeds **strictly one milestone at a time** (or one bounded step inside a milestone). Never improvise architecture, schema, API shapes, or motion effects in code without updating `SPEC.md` first.

### Mandatory Milestone Execution Loop

1. **Check prerequisites & `[V#]` tags:** Confirm upstream milestones, required owner answers (Appendix B), and any `[V#]` facts assigned to the milestone are resolved against official documentation.
2. **Reconcile `SPEC.md` gaps first:** Resolve any item in Section 3 (Spec Reconciliation Queue) for the current milestone by updating `SPEC.md` *before* writing code.
3. **Implement scoped deliverables:** Write only the modules, migrations, UI, and tests belonging to the active milestone.
4. **Run automated & manual gates:** Execute `pnpm check`, integration/E2E/axe/Lighthouse checks, and milestone-specific tests.
5. **Update `SPEC.md` & `PLAN.md`:** Record spike outcomes, remove verified `[V#]` tags from `SPEC.md`, update the `SPEC.md` §7.2 progress table and the checklists in this file, and update `README.md` if commands changed.
6. **Stop & demo on staging:** Confirm the owner can verify the milestone on the staging URL before starting the next milestone.

---

## 2. Architectural Constitution (Non-Negotiable Guardrails)

These rules from `SPEC.md` §§0.2–0.4, §2, §3, §5, and §6.7 apply to **every** milestone:

1. **Static first (`D2`, §0.4):** Public pages (`/`, `/produkty/[slug]`, `/archiwum`, `/archiwum/[slug]`, `/o-mnie`, legal pages) are prerendered at build time from Sanity. The live shop **never** calls Sanity at runtime.
2. **Server authority (§0.4, §5.2):** The browser is never trusted for price, stock, shipping cost, or time. All times are UTC epoch milliseconds; display converts to `Europe/Warsaw` via `Intl`.
3. **Money in integer grosz (§3.3):** All monetary values are integers (`*_minor` in `PLN`), formatted only in the UI with `Intl.NumberFormat('pl-PL')`.
4. **Database enforces inventory (`D23`, `I1`–`I6`):**
   - `I1`: `sold >= 0` and `reserved >= 0` (`CHECK`).
   - `I2`: `sold + reserved <= edition_size + stock_adjustment` (`CHECK`).
   - `I3`: `reserved` equals sum of quantities in active holds.
   - `I4`: `sold` equals sum of quantities in paid-or-later orders.
   - `I5`: Holds only transition forward from `active` (`WHERE status = 'active'`).
   - `I6`: Orders use the price snapshot from hold creation (`reservation_items.unit_price_minor`).
   - **Single-writer rule (§2.3):** Only `src/lib/domain/inventory.ts` may mutate `variants.reserved` or `variants.sold`.
5. **Zero fixed monthly cost (`D6`, §0.2, §1.2):** Every service must remain on a commercial-use-allowed free tier until traffic/waitlist tripwires dictate an explicit upgrade decision.
6. **Strict motion & performance budgets (`D5`, §§2.5–2.6, §2.12):**
   - Animate only `transform` and `opacity`; no scrubbed/scroll-linked JS effects; no disallowed effects (sparkles, WebGL, parallax, auto-advancing carousels).
   - Never hide or animate the LCP element on load.
   - `prefers-reduced-motion: reduce` and no-JS render plain vertical flow; `min(42svh, 300px)` sticky mobile cap; plain flow when viewport height `< 600px`.
   - Budgets: LCP `<= 2.0s` lab (`<= 2.5s` field), CLS `<= 0.02` lab (`<= 0.1` field), INP `<= 150ms` lab (`<= 200ms` field), Home JS `<= 70 KB` gzip, Home CSS `<= 25 KB` gzip, Fonts `<= 60 KB` (max 2 WOFF2 files with Latin Extended-A), Mobile Hero `<= 150 KB`, Initial transfer `<= 500 KB`.
7. **Accessibility by default (§2.10):** WCAG 2.1 AA, semantic HTML, native `<dialog>` for `CartDrawer` and `GalleryViewer`, `44x44px` minimum touch targets, `tabular-nums` counters, axe-core blocking in CI.
8. **Security by default (§5):** Strict Zod validation (max 8 KB body, unknown fields rejected), parameterized Drizzle queries, strict CSP without script `unsafe-inline`, Cloudflare Access + server-side JWT validation on `/admin/*` & `/api/admin/*`, no PII in logs, encrypted backups.
9. **Thin vendor adapters (§0.4):** `EmailProvider`, `PaymentProvider`, shipping, Turnstile, and rate limiting sit behind `src/lib/adapters/`.
10. **Polish copy centralization (§2.3, §6.7):** All UI strings live in `src/i18n/pl.ts`.
11. **Zero guessed facts (§6.7):** Do not assume volatile external limits/APIs; verify `[V#]` tags against official docs before coding against them.

---

## 3. Owner Prerequisites & Pre-Implementation Spec Reconciliation

### 3.1 Owner Input Gates (from `SPEC.md` Appendix B & §8)

| Question / Gate | Topic | Blocks Milestone | Notes |
| --- | --- | --- | --- |
| `#1` | Brand name & domain name; GitHub, Cloudflare, Sanity accounts | `M0` | Placeholder name acceptable in M0; real domain needed before M9/M19 |
| `#2` | Visual direction (references, typography, color mood) | `M1` | Needed to lock `tokens.css` & fonts |
| `#3` | Photography & video plan | `M2` | Shot list in Appendix C.3 serves as baseline |
| `#4` | Drop rhythm (frequency, day/hour, designs/units) | `M2`, `M6` | Appendix C.1 provides sample schedule/counts |
| `#10` | About page text & archive projects | `M2`, `M4` | Appendix C.2 provides sample archive projects |
| `#5`, `#6` | Purchase caps (`max_per_order`, `max_items_per_order`) & hold length (default 10 min) | `M7` | Required before locking reservation defaults |
| `#7`, `#8` | Support email & expected launch waitlist size | `M9` | Governs Resend/Brevo daily cap check |
| `#9` | Shipping carriers, parcel sizes, flat prices | `G2` (`M13`) | Launches manual Paczkomat flow |
| `G1` | Payments planning session (BLIK/cards, fees, provider) | `M12` (Launch blocker) | Fake provider bridges `M8`–`M11` |
| `G2` | Shipping planning session (InPost widget, price table) | `M13` (Launch blocker) | Manual labels in v1; API deferred |
| `G3` | Legal & compliance pack (terms, privacy, GPSR magnet warnings, JDG VAT/invoicing, licensing) | `M14` (Launch blocker) | No real sales before `G3` completes |

### 3.2 Pre-Implementation Spec Reconciliation Queue

Architectural gaps identified during spec review must be written into `SPEC.md` **before** implementing the affected milestone so `SPEC.md` remains the single source of truth:

| Target Milestone | Spec Gap to Reconcile in `SPEC.md` First | Target `SPEC.md` Section |
| --- | --- | --- |
| `M2` / `M3` | Add `VariantSelector` component/island contract specifying variant-to-price, `StockBadge`, `AddToCart`, and `Reel`/`GalleryViewer` photo sync. | `§2.4`, `§2.12` |
| `M5` | Replace derived-SKU `variants.id` PK with immutable Sanity surrogate (`productId:variantKey`) + `sku UNIQUE`; add `ip_hash` and `extended_at` to `reservations`; add `UNIQUE` on `orders.reservation_id` (drop redundant `reservations.order_id`); add optional `billing_data` JSON column on `orders` for Polish JDG VAT/NIP; mandate `Math.round(pricePln * 100)` during Sanity sync. | `§3.2`, `§3.7`, `§7.3 M2` |
| `M7` | Check `(session_hash, idempotency_key)` + payload hash *before* Step 5b (avoiding `UNIQUE` vs `CHECK` collision); enforce `is_active = 1` and active `drop_id` inside the atomic D1 batch; define short-TTL Turnstile session verification state (or per-reserve Turnstile); align `D13` rate limiting (Workers Rate Limiting / DO, never D1 rows) with §3.8 cleanup; enforce `Origin`/`Sec-Fetch-Site` on all mutating `/api/v1/*`. | `§3.4`, `§3.8`, `§5.2`, `§5.4` |
| `M8` / `M11` | Un-defer `POST /api/v1/checkout` contract (implementable with `FakePaymentProvider` in M8/M11, real provider in M12); include server-computed shipping options/prices in reservation responses and `priceMinor` in `GET /api/v1/stock`; couple `pending_payment` order expiry/cancellation to hold release/expiry; fix order state machine (`expired -> paid / refund_required`); preserve `I4` on damaged non-restocked cancellation (`sold -= qty; stock_adjustment -= qty`). | `§3.4`, `§3.5`, `§3.6`, `§4.2` |
| `M9` | Add `confirm_token_expires_at` and `unsubscribe_token_hash` (or stateless HMAC) to `waitlist_subscribers`; specify RFC 8058 `POST /api/v1/waitlist/unsubscribe` handling for mail-client one-click POSTs; add Resend `/emails/batch` + atomic `email_outbox` locking (`status = 'sending'`) + `Idempotency-Key`; add secondary non-email owner alert channel (Sentry / push webhook) for `outbox dead-letter`. | `§3.2`, `§3.6`, `§4.3`, `§6.4` |
| `M10` / `M15` | Specify Web Crypto JWKS caching + fail-closed local-dev admin mode + stateless admin CSRF token binding; split `SESSION_HMAC_SECRET`, `IP_HMAC_SECRET`, and unkeyed SHA-256 random tokens; send `Referrer-Policy: no-referrer`, mask PII, and scrub tokens from logs/Sentry on `/zamowienie/[token]` and `/lista/*`; set `COOP: same-origin-allow-popups` on `/kasa`; switch production Sanity deploy to explicit dispatch & build before `sync-catalog`. | `§3.3`, `§5.3`, `§5.5`, `§5.6`, `§6.2` |

---

## 4. Architecture & Execution Blueprint

### 4.1 Milestone Dependency Graph

```mermaid
flowchart TD
    M0["Wave 0: M0 Scaffold, Deploy, Spike & V-Checks"]
    M1["Wave 1A: M1 Design System & Shell"]
    M2["Wave 1A: M2 Sanity CMS & Pipeline"]
    M3["Wave 1A: M3 Home Reel & Drop States"]
    M4["Wave 1A: M4 Product Pages, Archive & SEO"]
    M5["Wave 1B: M5 D1 Schema, Sync & Sentry"]
    M6["Wave 1B: M6 Live Drop & Stock API"]
    M7["Wave 1B: M7 Reservation Engine & Sweeper"]
    M8["Wave 2: M8 Cart Drawer & Checkout Shell"]
    M9["Wave 2: M9 Waitlist & Email Outbox"]
    M10["Wave 2: M10 Admin Area + Access"]
    M11["Wave 3: M11 Order Lifecycle + Reconcile"]
    G1M12["Wave 4: G1 + M12 Payments"]
    G2M13["Wave 4: G2 + M13 Shipping"]
    G3M14["Wave 4: G3 + M14 Legal & Compliance"]
    M15["Wave 5: M15 Security Hardening"]
    M16["Wave 5: M16 Backups, Alerts & Runbook"]
    M17["Wave 5: M17 Perf & A11y Real Devices"]
    M18["Wave 5: M18 Load Test & Dress Rehearsal"]
    M19["Wave 5: M19 Production Launch"]

    M0 --> M1
    M0 --> M2
    M0 --> M5
    M1 --> M3
    M2 --> M3
    M3 --> M4
    M5 --> M6
    M3 --> M6
    M5 --> M7
    M3 --> M8
    M6 --> M8
    M7 --> M8
    M1 --> M9
    M5 --> M9
    M5 --> M10
    M7 --> M10
    M7 --> M11
    M8 --> M11
    M9 --> M11
    M10 --> M11
    M11 --> G1M12
    M11 --> G2M13
    M4 --> G3M14
    M9 --> G3M14
    M11 --> G3M14
    G1M12 --> M15
    G2M13 --> M15
    G3M14 --> M15
    M5 --> M16
    M11 --> M16
    M4 --> M17
    M8 --> M17
    M10 --> M17
    G1M12 --> M18
    G2M13 --> M18
    M15 --> M18
    M16 --> M18
    M17 --> M18
    G3M14 --> M19
    M18 --> M19
```

*(Per `SPEC.md` §7.2, Front-end track `M1`–`M4` and Back-end track `M5`–`M7` can run in sequence or swap order after `M0`.)*

### 4.2 Core Contracts Summary

- **Rendering split (`SPEC.md` §2.1–2.2):**
  - Static prerendered: `/`, `/produkty/[slug]`, `/archiwum`, `/archiwum/[slug]`, `/o-mnie`, legal routes.
  - On-demand Worker routes: `/kasa`, `/zamowienie/[token]`, `/lista/potwierdz`, `/lista/wypisz`, `/admin/*`, `/api/*`.
  - Dev-only: `/dev/*` (excluded from production).
- **Column ownership (`SPEC.md` §3.1–3.2):**
  - Sanity -> D1 `sync-catalog`: `drops` (`id`, `slug`, `title`, `opens_at`, `closes_at`, `announce_at`, `max_items_per_order`, `hold_minutes`, `catalog_version`, `synced_at`), `products`, `variants` (`sku`, `label`, `price_minor`, `edition_size`, `max_per_order`, `parcel_size`, `weight_g`, `is_active`) — **blocked after `opens_at` unless manual override**.
  - Runtime only: `variants.sold`, `variants.reserved`, `drops.announced_at`, `reservations`, `reservation_items`, `orders`, `order_items`, `payments`, `payment_events`, `waitlist_subscribers`, `email_outbox`, `audit_log`, `counters`.
  - Admin only: `drops.sales_enabled`, `drops.closed_early_at`, `variants.stock_adjustment`, order fulfilment/cancellation actions.
- **Standard Verification Commands (`SPEC.md` §6.7):**
  `pnpm dev` | `pnpm check` (lint, typecheck, unit/integration tests) | `pnpm test:e2e` | `pnpm db:migrate:local` | `pnpm db:seed` | `pnpm sync:catalog` | `pnpm build`.

---

## 5. Milestone-by-Milestone Execution Plan

---

### Wave 0 — Foundation & Technical Validation

#### `M0`: Accounts, scaffold, first deploy, fact verification
- **Goal & Spec Refs:** Establish repo, strict TypeScript Astro + Preact + Tailwind + Cloudflare Workers + D1 scaffold, CI/CD staging deploy, verify critical `[V#]` facts, and execute the M0 adapter spike. (`SPEC.md` §§1.1, 2.3, 6.1–6.2, 6.7, 7.3 M0, Appendix A)
- **Dependencies:** Owner prerequisite `#1` (GitHub repo, Cloudflare account, Sanity account; placeholder domain allowed).
- **Key Files:**
  - `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `astro.config.mjs`, `cloudflare.config.ts`, `drizzle.config.ts`
  - `AGENTS.md`, `.github/copilot-instructions.md`, `README.md`, `.dev.vars.example`, `.gitignore`, `public/_headers`
  - `.github/workflows/ci.yml`, `.github/workflows/deploy-staging.yml`, `.github/dependabot.yml`
  - `src/env.d.ts`, `src/lib/security/env.ts`, `src/lib/http/health.ts`, `src/pages/api/health.ts`, `src/pages/index.astro`, `src/worker/{entrypoint,scheduled}.ts`
  - `vitest.config.ts`, `vitest.workers.config.ts`, `playwright.config.ts`, `tests/unit/smoke.test.ts`, `tests/integration/health.test.ts`, `tests/e2e/smoke.spec.ts`
- **Ordered Steps:**
  - [x] **Verify `[V#]` docs first:** Verified `[V1]`–`[V6]`, `[V11]`, `[V12]`, `[V16]`, `[V17]` against official docs/registries; updated `SPEC.md` and cleaned verified tags (`[V5]` WAF/Bot Fight Mode deferred to M7/M15).
  - [x] **Initialize toolchain:** Installed `pnpm@12.29` (`minimumReleaseAge: 1440`), `astro@7.5`, `@astrojs/cloudflare@15.0`, `@astrojs/preact@6.1`, `tailwindcss@4.3` (`@tailwindcss/vite`), `typescript@5.9`, ESLint, Prettier, `astro check`, `vitest@5.1` + `@cloudflare/vitest-plugin@1.12`, Playwright `1.66`, `cf@1.1`.
  - [x] **Author governance files:** Created `AGENTS.md`, `.github/copilot-instructions.md`, and `README.md` with standard commands (`SPEC.md` §6.7).
  - [x] **Configure Cloudflare & D1 locally:** Configured `cloudflare.config.ts` (`DB` D1 binding, `ENVIRONMENT`, `* * * * *` cron trigger), `.dev.vars.example`, and `src/lib/security/env.ts` (`PUBLIC_` secret guard).
  - [x] **Implement `/api/health`:** `GET /api/health` executes `SELECT 1 AS ok` via `import { env } from 'cloudflare:workers'` and returns JSON with `Cache-Control: no-store`.
  - [x] **Run M0 Technical Spike:** Confirmed (a) D1 access via `cloudflare:workers`, (b) `scheduled()` works in the same Worker via `src/worker/entrypoint.ts`, (c) dry-run Worker upload is `586.54 KiB` (`155.10 KiB` gzip) and local D1 query takes ~1 ms. Recorded in `SPEC.md` §§3.8 & 7.3.
  - [x] **Set up CI/CD:** Created `.github/workflows/ci.yml` (pinned SHAs, frozen lockfile, `pnpm check`, `pnpm build`, Playwright E2E, `pnpm audit`, gitleaks) and `.github/workflows/deploy-staging.yml` (`build:staging` + `cf deploy -m staging --prebuilt`).
  - [x] **Owner cloud finish:** Created GitHub repo (`https://github.com/Pycio94/pycshop.git`), authenticated `cf`, created EU `pycshop-staging` D1 database, added `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID` secrets, deployed `main`, and verified live staging `/` and `/api/health`.
- **Verification & Acceptance Gate:**
  - [x] `pnpm check` and `pnpm test:e2e` pass locally (`astro check` 0 errors, Vitest unit 3/3, Vitest `workerd` D1 2/2, Playwright E2E 1/1).
  - [x] PR CI passes and live staging (`https://pycshop-staging.krepiec15.workers.dev`) serves `/` and `GET /api/health` (`200` `{"ok":true,"db":"ok"}`, `593.43 KiB` / `155.46 KiB` gzip, `17 ms` startup).
  - [x] `[V1]`–`[V6]`, `[V11]`, `[V12]`, `[V16]`, `[V17]` verified and spike results recorded in `SPEC.md`.

---

### Wave 1A — Front-End & Content Track

#### `M1`: Design system and site shell
- **Goal & Spec Refs:** Build visual tokens, self-hosted Polish typography, base layout, accessibility shell, `Reveal` utility, error pages, and `/dev/components`. (`SPEC.md` §§2.3–2.6, 2.8, 2.10, 7.3 M1)
- **Dependencies:** `M0`, Owner prerequisite `#2` (visual direction).
- **Key Files:**
  - `public/fonts/*.woff2`, `src/styles/tokens.css`, `src/styles/base.css`, `src/styles/motion.css`
  - `src/i18n/pl.ts`
  - `src/lib/motion/reduced-motion.ts`, `src/lib/motion/reveal.ts`
  - `src/layouts/BaseLayout.astro`, `src/components/ui/*` (`Button`, `Badge`, `Dialog`, `Icon`, `VisuallyHidden`)
  - `src/components/sections/{SiteHeader,SiteFooter,SkipLink}.astro`
  - `src/pages/404.astro`, `src/pages/500.astro`, `src/pages/dev/components.astro`
  - `scripts/check-contrast.ts`
- **Ordered Steps:**
  - [x] Self-host <= 2 variable WOFF2 font files (`<= 60 KB` total) subsetted with **Latin Extended-A** (`ą ć ę ł ń ó ś ź ż`), preloaded with `font-display: swap` and adjusted `size-adjust`/`ascent-override` (`Plus Jakarta Sans Variable`, 2 files, `49,076` bytes).
  - [x] Define cool tactile Neumorphism color, fluid `clamp()` type/spacing, radii, `scrollbar-gutter: stable`, `svh`/`dvh`, `--reel-aspect`, and `--dur-*`/`--ease-*` tokens in `tokens.css`.
  - [x] Build `BaseLayout.astro` with `lang="pl"`, skip link, landmarks, reserved footer legal/consent gate slots, `html.js` initializer + `<noscript>` and 3s reveal failsafe.
  - [x] Implement `src/lib/motion/reduced-motion.ts` and `reveal.ts` (one shared `IntersectionObserver`, one-shot entrances, instant fallback under `prefers-reduced-motion: reduce`).
  - [x] Build UI primitives, `404`/`500` pages, and non-production `/dev/components` gallery (404 in production).
- **Verification & Acceptance Gate:**
  - [x] Automated token contrast script (`scripts/check-contrast.ts`) passes WCAG AA on all 20 token pairs and verifies font budget (`49,076 <= 61,440` bytes).
  - [x] Playwright + `@axe-core/playwright` finds zero serious/critical issues on `/`, `/404`, and `/dev/components`.
  - [x] Keyboard tab order, `<dialog>` focus restoration, `320px`/`360px`/`768px`/`1280px` zero overflow, `CLS = 0`, and `prefers-reduced-motion` verified (`BaseLayout` CSS `6.29 KB` gzip).

#### `M2`: CMS and content pipeline
- **Goal & Spec Refs:** Provision Sanity Studio schemas, build-time Zod-validated query layer, media helpers, Appendix C demo fixtures, and staging/prod webhook trigger. (`SPEC.md` §§1.1 D8/D10/D24, 2.7, 3.1, 7.3 M2, Appendix A `[V7, V18]`, Appendix C)
- **Dependencies:** `M0`, Owner prerequisites `#3`, `#4`, `#10`. Reconcile `VariantSelector` photo-linking schema needs first.
- **Key Files:**
  - `studio/` (`siteSettings`, `drop`, `product` with `variants[]`, `project`, `page` schemas)
  - `src/lib/cms/client.ts`, `src/lib/cms/queries.ts`, `src/lib/cms/schemas.ts` (Zod)
  - `src/components/media/{MediaImage,MediaVideo}.astro`
- **Ordered Steps:**
  - [x] Verify `[V7]` and `[V18]` against Sanity docs and update `SPEC.md`.
  - [x] Create Sanity Studio schemas (`studio/`) with strict validation: required `alt` (unless explicitly decorative), minimum photo long edge `>= 2000px`, unique SKU, `pricePln` multiples of `0.01`, `edition_size >= 0`, `parcel_size` (`A`/`B`/`C`), `weight_g`, and optional `linkedPhotoKey` variant-to-photo mapping.
  - [x] Create **Appendix C** demo fixtures (`src/lib/cms/fixtures.ts`, `public/images/demo/`) and `scripts/seed-sanity.ts` (`--dry-run` verified: 12 mutations for `drop-01-swiateczny-crash`, `drop-00-jesienny-crash`, 3 archive projects, `o-mnie`).
  - [x] Build typed Zod-validated Sanity fetchers (`src/lib/cms/client.ts`, `queries.ts`, `schemas.ts`: `published` for production, `previewDrafts` via `SANITY_READ_TOKEN` for staging, fixture fallback when unset), build-time Vite virtual snapshot (`src/lib/cms/vite-snapshot-plugin.ts`), GROQ `null` normalization, and static prerendered `/catalog.json`.
  - [x] Implement `MediaImage` (Sanity CDN `auto=format`, `q=75`, `srcset`/`sizes`, LQIP/dominant-color placeholder without `filter: blur()`) and `MediaVideo` (`720p`/`1080p` MP4 `<= 3 MB`, `preload="none"`, poster, `IntersectionObserver` >= 50% play/pause, pause button for > 5s, `Save-Data` & reduced-motion aware).
  - [x] Wire `sanity-change` `repository_dispatch` trigger in `.github/workflows/deploy-staging.yml` and document Sanity Studio + webhook setup in `studio/README.md` and `README.md`.
  - [x] **Owner cloud finish (Sanity):** Created Sanity project `wbbjqt44`, deployed hosted Studio, configured `SANITY_PROJECT_ID` / `SANITY_DATASET` / `SANITY_READ_TOKEN` + `sanity-change` webhook, and verified live staging rebuilds (`"source":"sanity"` on `/catalog.json`).
- **Verification & Acceptance Gate:**
  - [x] Editing in Sanity Studio triggers `sanity-change` webhook and updates staging within ~1–5 minutes (verified live against `wbbjqt44`, `https://pycshop-staging.krepiec15.workers.dev/catalog.json` returns `"source":"sanity"`).
  - [x] Invalid CMS fixture (missing alt text, bad SKU, < 2000px image, non-cent price, overlapping drops, oversized video, plus GROQ nulls) fails validation cleanly (`tests/unit/cms-schemas.test.ts` + `cms-media.test.ts`, 17/17 unit tests passing; `< 2000 px` gate also verified live against `wbbjqt44`).
  - [x] Blocking `sanity.io` network access at runtime leaves the built staging site and `/catalog.json` 100% functional (`tests/e2e/m2-cms.spec.ts`, 7/7 Playwright tests passing).

#### `M3`: Home page: hero, drop states, product stages
- **Goal & Spec Refs:** Implement the static Hero, `DropHeader`, `ProductChapter`, `Reel` scrollytelling stage, `PhotoGrid`, lazy `GalleryViewer`, `VariantSelector` (reconciled), and build-time drop state fixtures. (`SPEC.md` §§2.4, 2.5, 2.8, 2.12, 7.3 M3)
- **Dependencies:** `M1`, `M2`. Reconcile `VariantSelector` in `SPEC.md` first.
- **Key Files:**
  - `src/pages/index.astro`, `src/pages/dev/states.astro`
  - `src/components/sections/{Hero,DropHeader,ProductChapter,PhotoGrid,WaitlistCta}.astro`
  - `src/components/islands/{GalleryViewer,VariantSelector}.tsx`
  - `src/lib/motion/reel.ts`
- **Ordered Steps:**
  - [x] Build static `Hero` + `DropHeader`: cover LCP image (`fetchpriority="high"`, preloaded with `imagesrcset`, never animated on load, never video), brand intro, drop status block, non-looping scroll cue.
  - [x] Implement `ProductChapter` and `Reel` (`src/lib/motion/reel.ts`, `1.73 KB` gzip `<= 4 KB`): single DOM vertical flow upgraded only when JS + `prefers-reduced-motion: no-preference` + viewport height `>= 600px`.
  - [x] Enforce `Reel` mechanics from §2.12: fixed `--reel-aspect`, `>= 1024px` 2-col sticky, `< 1024px` top sticky capped at `min(42svh, 300px)` with matching `scroll-padding-*`, one shared `IntersectionObserver`, discrete CSS crossfades (`350ms` intra-product, `650ms` + `scale(1.03->1)` inter-product), fast-scroll coalescing, max 3 populated media layers, `img.decode()` before promoting incoming photo, `aria-hidden="true"` on sticky visual layer.
  - [x] Implement `PhotoGrid` and on-demand `GalleryViewer` (`1.83 KB` gzip `<= 10 KB`): native `<dialog>` `showModal()`, `150ms` fade, CSS `scroll-snap-type: x mandatory`, `44x44px` controls, `tabular-nums` counter, keyboard (`ArrowLeft`/`ArrowRight`/`Home`/`End`/`Esc`), neighbor preloading (`i-1`, `i`, `i+1`), `aria-live="polite"` announcements.
  - [x] Implement `VariantSelector` synchronizing selected variant label, price, and linked reel photo (`pyc:variant-photo` event) without scroll jump.
  - [x] Create `/dev/states` (non-prod, 404 in prod) rendering all drop states (`none`, `upcoming`, `live`, `paused`, `sold_out`, `sold_out (held)`, `closed`) from Appendix C fixtures.
- **Verification & Acceptance Gate:**
  - Budgets verified (`2026-12-18`): `reel` `1.73 KB` gzip (`<= 4 KB`), lazy `GalleryViewer` `1.83 KB` gzip (`<= 10 KB`), initial home JS `18.39 KB` gzip (`<= 70 KB`), CSS `7.35 KB` gzip (`<= 25 KB`), font `49,076` B (`<= 61,440` B).
  - Playwright + axe (`13/13` passing), `31/31` Vitest unit tests, `2/2` D1 integration tests, live `wbbjqt44` build (`none` portfolio mode) passing; `CLS <= 0.02`, zero overflow at `320`/`360`/`768`/`1280` px, reduced-motion & no-JS renders expose 100% of content.
  - Real mid-range Android 10s scroll trace & blocking Lighthouse CI gate deferred to `M17` per `SPEC.md`.

#### `M4`: Product pages, archive, SEO
- **Goal & Spec Refs:** Build `/produkty/[slug]`, `/archiwum`, `/archiwum/[slug]`, `/o-mnie`, reserved legal route stubs, and complete technical SEO/structured data. (`SPEC.md` §§2.2, 2.5, 2.9, 2.12, 7.3 M4, Appendix C.2)
- **Dependencies:** `M3`.
- **Key Files:**
  - `src/pages/produkty/[slug].astro`, `src/pages/archiwum/index.astro`, `src/pages/archiwum/[slug].astro`, `src/pages/o-mnie.astro`
  - `src/components/sections/ArchiveGrid.astro`, `src/components/Seo.astro`
  - `public/robots.txt`, `astro.config.mjs` (sitemap integration)
- **Ordered Steps:**
  - [x] Build `/produkty/[slug]` reusing `Reel`, `PhotoGrid` (`#photos`), `GalleryViewer`, `VariantSelector` (`#buy-box`), specs, story, magnet safety note, and mobile sticky action bar (`safe-area-inset-bottom` safe).
  - [x] Build `/archiwum`, `/archiwum/[slug]`, `/o-mnie`, and reserved legal route stubs (`/regulamin`, `/polityka-prywatnosci`, `/cookies`, `/dostawa-i-zwroty`) populated with Appendix C.2 ended drops (`"Zakończono"`) and portfolio projects (graceful empty state when Sanity has none).
  - [x] Build `Seo.astro` + `src/lib/seo/structured-data.ts`: unique `<title>` & meta description, canonical URL, `Organization`, `WebSite`, `BreadcrumbList`, and `Product`+`Offer` JSON-LD (`escapeJsonLd`), plus `1200x630` hotspot-cropped Open Graph / Twitter images.
  - [x] Add zero-dependency static `/sitemap.xml` (public routes only, excludes `/dev`, `/admin`, `/api`, `/kasa`, `/zamowienie`, `/lista`) and mode-aware `/robots.txt` (`Disallow: /` on staging), plus staging `noindex` meta tag.
  - [x] Keep cross-document View Transitions off in v1 (normal navigation per `SPEC.md` §2.5; optional real-device evaluation deferred to `M17`).
- **Verification & Acceptance Gate:**
  - [x] `37/37` Vitest unit tests (`seo.test.ts` included), `2/2` D1 integration tests, `78` files `astro check` 0 errors/warnings/hints.
  - [x] `24/24` Playwright E2E tests (`m4-pages-seo.spec.ts`): axe WCAG 2.1 AA on all templates, zero overflow at `320`/`360`/`768`/`1280` px, JSON-LD validates, `sitemap.xml` excludes private routes, internal link checker reports 0 broken links, `#photos` `GalleryViewer` works on product & archive detail pages.
  - [x] Live Sanity `wbbjqt44` staging build verified clean (12 routes). Blocking Lighthouse SEO/Accessibility `100` CI gate scheduled for `M17`.

---

### Wave 1B — Back-End, Inventory & Live State Track

#### `M5`: Database foundation, catalog sync, observability baseline
- **Goal & Spec Refs:** Provision staging & production D1 databases, Drizzle schema & SQL migrations (`CHECK` constraints), idempotent `sync-catalog` with freeze guard, structured logging, and Sentry integration. (`SPEC.md` §§1.1 D7/D15/D24, 3.1–3.4, 3.7, 6.4, 7.3 M5, Appendix A `[V3, V15]`)
- **Dependencies:** `M0`. **Reconcile `SPEC.md` §3.2 schema updates first** (surrogate `variants.id` + `sku UNIQUE`, `ip_hash` & `extended_at` on `reservations`, `UNIQUE` on `orders.reservation_id`, optional `billing_data` JSON on `orders`, `Math.round` price conversion).
- **Key Files:**
  - `src/db/schema.ts`, `src/db/client.ts`, `migrations/*.sql`
  - `scripts/sync-catalog.ts`, `scripts/seed-dev.ts`
  - `src/lib/http/{handler,error-format,logger}.ts`
- **Ordered Steps:**
  - [x] Verify `[V3]` and `[V15]` (D1 limits, Time Travel, Sentry Free EU data residency `*.ingest.de.sentry.io`, zero-dep Envelope client decision) and update `SPEC.md`.
  - [x] Define Drizzle schema & SQL migrations (`src/db/schema.ts`, `src/db/client.ts`, `migrations/0001_initial.sql`) for all 13 tables including `CHECK` constraints (`I1`, `I2`) and `reservations_due` / `session` / `ip` indexes.
  - [x] Implement `scripts/seed-dev.ts` using Appendix C fixtures for local development & Playwright E2E (`f28b8211-bd91-400e-bb4e-d2a76c58beda`).
  - [x] Implement `src/lib/domain/catalog-sync.ts` & `scripts/sync-catalog.ts` (`node:sqlite` for local, `cf d1 query <uuid>` for remote): reads Sanity/fixtures, computes `Math.round(pricePln * 100)`, prints readable diff, rejects overlapping active/upcoming drops, soft-deactivates removed variants (`is_active = 0`), enforces freeze guard after `opens_at` (with audited override), and **never** writes runtime or admin-owned columns.
  - [x] Wire zero-dependency PII-scrubbed Sentry v7 EU Envelope client (`src/lib/http/sentry.ts`), `error-format.ts`, `handler.ts`, and structured JSON logger (`logger.ts`) into `/api/health` and `scheduled.ts`.
  - [x] Add staging D1 migration step (`cf d1 migrations apply f28b8211-bd91-400e-bb4e-d2a76c58beda -m staging`) to `.github/workflows/deploy-staging.yml`.
- **Verification & Acceptance Gate:**
  - [x] Migrations apply cleanly from empty local D1 (`pnpm db:migrate:local`) and `workerd` Miniflare D1; staging migration runs automatically in `deploy-staging.yml` on push.
  - [x] Running `pnpm db:seed` then `pnpm sync:catalog -- --local` a second time outputs `Catalog sync: no changes (idempotent).` and integration tests prove `sold`, `reserved`, `stock_adjustment`, and `sales_enabled` are preserved.
  - [x] Integration tests (`tests/integration/m5-db-sync.test.ts`, `6/6` passing) prove freeze guard blocks live price/edition edits and SQLite `CHECK` constraints reject `sold + reserved > edition_size + stock_adjustment` and negative counters.
  - [x] Sentry envelope formatting, PII scrubbing, EU DSN parsing, and unexpected `500` capture verified via `tests/unit/observability.test.ts` (`47/47` unit tests passing); live Sentry delivery activates once owner creates free EU Sentry project and sets `SENTRY_DSN` secret.

#### `M6`: Drop state and live stock
- **Goal & Spec Refs:** Implement pure `getDropState`, edge-cached public drop/stock endpoints, `server-clock` offset sync, and `DropStatus` / `StockBadge` islands. (`SPEC.md` §§2.4, 2.11, 3.5, 3.6, 7.3 M6)
- **Dependencies:** `M3`, `M5`.
- **Key Files:**
  - `src/lib/domain/drop-state.ts`, `src/lib/domain/money.ts`
  - `src/pages/api/v1/drop.ts`, `src/pages/api/v1/stock.ts`
  - `src/lib/client/server-clock.ts`
  - `src/components/islands/{DropStatus,StockBadge}.tsx`
- **Ordered Steps:**
  - [x] Implement pure `getDropState(drop, now, availability)` (incl. `closedEarlyAt`, `selectCurrentDrop`, `computeEdgeCacheMaxAge`) covering `none`, `upcoming`, `live`, `paused`, `sold_out`, `closed` with UTC epoch millisecond comparisons.
  - [x] Implement `GET /api/v1/drop` and `GET /api/v1/stock` with 5s edge caching (`src/lib/http/cache.ts`) clamped near `opens_at`/`closes_at`, returning `serverNow`, variant stock state (`in_stock`, `low` when `<= 3`, `held`, `sold_out`), exact count only when `<= 3`, and authoritative `priceMinor`.
  - [x] Implement `server-clock.ts` (`serverNow - Date.now()`), `DropStatus.tsx` (fixed dimensions, accessible text, visual digits `aria-hidden`), and `StockBadge.tsx`.
  - [x] Implement shared `live-drop-store.ts` polling rules: initial load refresh, max 15s ± 20% jitter while live/held/paused & visible, precise wakeup right after `opens_at`, stop when sold out (`!onlyHeld`)/closed/none, immediate refresh on `visibilitychange`.
- **Verification & Acceptance Gate:**
  - [x] `55/55` Vitest unit tests verify every `getDropState` transition, exact `opens_at`/`closes_at` second boundaries, Europe/Warsaw spring/autumn DST dates, stock buckets, server clock, and jitter/stop rules.
  - [x] Playwright E2E (`m6-live-drop.spec.ts` + fixed `m3-home.spec.ts`, `27/27` across suite) proves an `upcoming` page unlocks to `live` automatically without reload, polling stops when `sold_out` (`!onlyHeld`), and hydration keeps `CLS <= 0.02`.
  - [x] `8/8` `workerd` D1 integration tests log `rowsRead` (`19` rows/snapshot on seeded drop) and `sqlDurationMs` (`0–1 ms`); home JS `22.53 KB` gz (`<= 70 KB`), CSS `7.58 KB` gz (`<= 25 KB`).

#### `M7`: Reservation engine
- **Goal & Spec Refs:** Build the atomic D1 reservation engine, idempotency, session cookie, Turnstile, layered rate limiting, minute cron sweeper, and `check-invariants`. (`SPEC.md` §§1.1 D12/D13/D22/D23, 3.3, 3.4, 3.6, 3.8, 5.4, 7.3 M7)
- **Dependencies:** `M5`, Owner prerequisites `#5`, `#6`. **Reconcile `SPEC.md` §3.4 & §5.4 gaps first** (idempotency check before Step 5b, atomic `is_active` & active-drop enforcement in batch, Turnstile verification scope, non-D1 rate-limiting backend, mutating API `Origin`/`Sec-Fetch-Site` check).
- **Key Files:**
  - `src/lib/domain/inventory.ts` (exclusive writer of `reserved` and `sold`)
  - `src/lib/adapters/{turnstile,rate-limit}.ts`, `src/lib/http/session.ts`, `src/lib/security/hmac.ts`
  - `src/pages/api/v1/reservations/index.ts`, `src/pages/api/v1/reservations/current.ts`
  - `src/worker/scheduled.ts` (or sibling cron Worker per M0 spike)
  - `scripts/check-invariants.ts`
- **Ordered Steps:**
  - [x] Implement `__Host-sid` session cookie (`HttpOnly; Secure; SameSite=Lax; Path=/`) hashed with `SESSION_HMAC_SECRET`, plus daily-salted `ip_hash` (`IP_HMAC_SECRET`), `Origin`/`Sec-Fetch-Site` check, and `8 KB` JSON body limit.
  - [x] Implement `Turnstile` adapter (official test keys in local/staging, `siteverify` in prod) and non-D1 rate-limiting adapter (Workers Rate Limiting binding / isolate fallback: `6/min` per `ip_hash`, `4/min` per session, max 1 active hold/session, max 10 active holds/`ip_hash`).
  - [x] Implement `POST /api/v1/reservations` in `src/lib/domain/inventory.ts` (Zod `.strict()`, pre-batch idempotency + `payload_hash` check, drop `live` & active-drop membership, `expectedTotalMinor` -> `PRICE_CHANGED`, single atomic `db.batch()` enforcing `is_active = 1` + `CHECK`, `meta.changes === 1` check, `409 INSUFFICIENT_STOCK`).
  - [x] Implement `GET /api/v1/reservations/current` and `DELETE /api/v1/reservations/current` (idempotent release).
  - [x] Implement minute cron expired-hold sweeper (`src/worker/scheduled.ts`) and `scripts/check-invariants.ts` verifying `I1`–`I4`.
- **Verification & Acceptance Gate (All 8 Required Tests from `SPEC.md` §3.4):**
  1. [x] 100 parallel `reserve` calls on a 1-piece variant yield **1 success** and **99 `INSUFFICIENT_STOCK`** (`workerd` D1, 271 ms).
  2. [x] Multi-item cart where item #2 is sold out holds **nothing** (atomic rollback).
  3. [x] Expired holds release via both sweeper and next `reserve` call; repeated release is a no-op.
  4. [x] Duplicate `Idempotency-Key` returns identical reservation; mismatched payload rejects cleanly (`409`).
  5. [x] Randomized property-based sequence (60 ops) never violates `I1`–`I4`.
  6. [x] Stale `expectedTotalMinor` returns `PRICE_CHANGED` with current server prices.
  7. [x] Admin `stock_adjustment` below `sold + reserved` is rejected by DB `CHECK`.
  8. [x] Branch coverage of `src/lib/domain/inventory.ts` is **`93.54%`** (`100%` stmts/funcs/lines, target `>= 90%`).

---

### Wave 2 — Shopping UX, Communication & Operations

#### `M8`: Cart and slide-over checkout shell
- **Goal & Spec Refs:** Build client cart store, accessible `<dialog>` `CartDrawer`, `AddToCart`, live stock/price-change recovery, and `/kasa` checkout shell wired to `FakePaymentProvider`. (`SPEC.md` §§2.4, 2.10, 2.11, 3.6, 4.1, 7.3 M8)
- **Dependencies:** `M3`, `M6`, `M7`. **Reconcile `POST /api/v1/checkout` contract & shipping preview response in `SPEC.md` first.**
- **Key Files:**
  - `src/lib/client/cart-store.ts` (`cart:v1` localStorage)
  - `src/components/islands/{AddToCart,CartButton,CartDrawer,CheckoutForm}.tsx`
  - `src/pages/kasa.astro`, `src/pages/api/v1/checkout.ts`
  - `src/lib/adapters/payments/{types,fake}.ts`
- **Ordered Steps:**
  - [x] Implement `cart-store.ts` (`{variantId, qty}` under `cart:v1`, zero deps, pruned against `catalog.json`, never holding authoritative prices).
  - [x] Implement `AddToCart` (honoring `max_per_order`, disabled until `live`, wired into `VariantSelector` with inline quantity stepper and open-cart link) and `CartButton` (`client:idle`, `tabular-nums` count bump, `0.88 KB` gz).
  - [x] Implement `CartDrawer` (`<dialog>` `showModal()`, `1.10 KB` gz shell with `CartDrawerBody` lazy-loaded on first open, polite `aria-live` announcements, Turnstile pre-warmed on drawer open, triggers `POST /api/v1/reservations`).
  - [x] Build `/kasa` + `CheckoutForm` (`client:load`, `noindex`, `no-store`, `COOP: same-origin-allow-popups`): synced hold timer (announced at 5 min, 1 min, expiry), contact details (`name`, `email`, `phone` with proper `autocomplete`/`inputmode`), shipping method selector (server-computed `A`/`B`/`C` prices from `src/lib/domain/shipping.ts`), `PRICE_CHANGED` / `INSUFFICIENT_STOCK` / `RESERVATION_EXPIRED` recovery UI, and `FakePaymentProvider` `"Zapłać (test)"` action via `POST /api/v1/checkout` (disabled in `production`).
- **Verification & Acceptance Gate:**
  - [x] Unit (`70/70`), `workerd` D1 integration (`16/16`), and Playwright E2E (`32/32`) cover add, reload persistence, checkout, hold countdown, expiry recovery, sold-out-mid-checkout, price-changed flow, and tampered `localStorage` rejection.
  - [x] Keyboard-only, focus return (`Esc`), `320px`/`360px` mobile zero-overflow, `0` CLS on drawer open/close, and axe-core WCAG 2.1 AA clean on all routes including open `CartDrawer` and `/kasa`.
  - [x] Budgets & invariants verified: transitive home JS `24.47 KB` gz (`<= 70 KB`), CSS `8.21 KB` gz (`<= 25 KB`), `inventory.ts` branch coverage `93.54%` (`100%` stmts/funcs/lines), invariants `I1`–`I4` OK.

#### `M9`: Waitlist and email foundation
- **Goal & Spec Refs:** Build `EmailProvider` (Resend + local file transport), durable `email_outbox` + retry/dead-letter cron, Polish email templates, double opt-in waitlist, and domain email DNS. (`SPEC.md` §§1.1 D11, 3.6, 3.8, 4.3, 7.3 M9, Appendix A `[V8]`)
- **Dependencies:** `M1`, `M5`, Owner prerequisites `#1` (domain), `#7`, `#8`. **Reconcile `SPEC.md` §3.2 & §4.3** (`confirm_token_expires_at`, `unsubscribe_token_hash`, RFC 8058 `List-Unsubscribe-Post`, Resend batch API + outbox row lock, secondary dead-letter alert).
- **Key Files:**
  - `src/lib/adapters/email/{types,resend,local}.ts`, `src/lib/email/templates/*.ts`
  - `src/pages/api/v1/waitlist/index.ts`, `src/pages/api/v1/waitlist/{confirm,unsubscribe}.ts`
  - `src/pages/lista/{potwierdz,wypisz}.astro`
- **Ordered Steps:**
  - [x] Verify `[V8]` (Resend Free `100/day`, `3,000/mo`, `/emails/batch` <= 100, `Idempotency-Key`, EU sending caveat; Brevo Free `300/day` fallback) and update `SPEC.md`.
  - [x] Implement `EmailProvider` (`ResendEmailProvider` HTTP `fetch` + batch + `Idempotency-Key`; `workerd`-safe `LocalEmailProvider` ring buffer + sanitized logs; `pnpm emails:export` writes `.dev/emails/*.html`) and 6 inline-CSS Polish templates with HTML escaping & RFC 8058 headers on `drop_alert`.
  - [x] Implement durable `email_outbox` worker step in cron (atomic `status = 'sending'` claim + 5m stale recovery, `1m -> 5m -> 30m` backoff, 4th-attempt `dead_letter` + secondary non-email owner alert via Sentry/webhook).
  - [x] Implement waitlist signup (`POST /api/v1/waitlist` with Turnstile, `5/hr` IP rate limit, uniform anti-enumeration response, 10m confirmation throttle without rotating active token), double opt-in confirm page (`/lista/potwierdz` button-triggered POST), unsubscribe page (`/lista/wypisz`) + RFC 8058 one-click `POST`, and `0003_waitlist_tokens.sql` migration.
  - [ ] Configure SPF, DKIM, and DMARC (`p=none` initially) on the real domain (waiting on owner prerequisite `#1` real domain, `#7` support email, `#8` expected launch waitlist size).
- **Verification & Acceptance Gate:**
  - [x] Unit (`76/76`, incl. all 6 Polish email templates, XSS escaping, Resend batching, HMAC tokens, 5/hr rate limit) pass.
  - [x] Integration (`19/19` on real `workerd` D1) confirm uniform signup, non-rotating 10m `dedupe_key` throttle, confirm/expiry, unsubscribe, `1m -> 5m -> 30m` backoff -> `dead_letter` + secondary alert, and scheduled `drop_alert` + pending cleanup.
  - [x] Playwright E2E (`35/35` incl. `m9-waitlist.spec.ts` + rerun `m3-home.spec.ts` 6/6) pass with `no-store`, `Referrer-Policy: no-referrer`, `noindex`, axe-core clean, transitive home JS `26.53 KB` gz (`<= 70 KB`), CSS `8.24 KB` gz (`<= 25 KB`).
  - [ ] Manual render check of sent test emails in Gmail + one other email client (previews exported via `pnpm emails:export` to `.dev/emails/*.html`).

#### `M10`: Admin (operations) area
- **Goal & Spec Refs:** Protect `/admin/*` & `/api/admin/*` with Cloudflare Access + server JWT validation and build mobile-usable operations pages with full audit logging. (`SPEC.md` §§1.1 D9/D14, 3.7, 5.3, 7.3 M10, Appendix A `[V10]`)
- **Dependencies:** `M5`, `M7`. **Reconcile `SPEC.md` §5.3** (Web Crypto JWKS caching, fail-closed local dev auth gate, stateless admin CSRF token binding).
- **Key Files:**
  - `src/lib/security/{access-jwt,admin-csrf}.ts`
  - `src/pages/admin/{index,orders,stock,waitlist,audit}.astro`, `src/pages/admin/orders/[id].astro`
  - `src/pages/api/admin/*.ts`
- **Ordered Steps:**
  - [x] Verify `[V10]` (Cloudflare Zero Trust Free: 50 users/seats, OTP/Google/GitHub IdPs + MFA, path policies, RS256 `Cf-Access-Jwt-Assertion` + `/cdn-cgi/access/certs` JWKS) and update `SPEC.md`.
  - [x] Implement fail-closed `Cf-Access-Jwt-Assertion` verifier (`src/lib/security/access-jwt.ts`: pure Web Crypto RS256 JWKS cache + `kid` rotation refresh, `aud`, `iss`, `exp`, `nbf`, `email in ADMIN_EMAILS`), stateless email-bound CSRF (`src/lib/security/admin-csrf.ts`), `Origin`/`Sec-Fetch-Site`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY`.
  - [x] Build mobile-friendly card-based `/admin` views (zero JS islands): dashboard (live drop status, 80% waitlist daily cap warning, outbox queue), orders list & detail (suspicious-pattern flags), stock correction (`stock_adjustment` via `inventory.ts`, mandatory reason, `CHECK`-guarded), drop kill switch (`sales_enabled`), close early & GitHub rebuild dispatch (checkbox-confirmed), waitlist counts/formula-safe CSV export/drop-alert preview & trigger, and `audit_log` viewer.
- **Verification & Acceptance Gate:**
  - [x] Automated security tests (unit `81/81` incl. real Web Crypto RSA-2048 JWTs + E2E `37/37`) prove missing, expired, wrong-`aud`, forged, or non-allowlisted Access JWTs return `403` + `no-store` on every `/admin/*` and `/api/admin/*` route (and `ADMIN_DEV_EMAIL` is ignored outside `local`).
  - [x] Every admin mutation writes a before/after `audit_log` row (`20/20` real `workerd` D1 integration tests).
  - [x] `/dev/admin-preview` verified usable at `360px` and `1280px` with zero horizontal overflow and axe-core WCAG 2.1 AA clean.

---

### Wave 3 — End-to-End Order Lifecycle

#### `M11`: Order lifecycle with the fake payment provider
- **Goal & Spec Refs:** Connect holds -> orders -> fake payment -> fulfilment states -> buyer status page -> emails -> nightly reconciliation. (`SPEC.md` §§3.4–3.6, 3.8, 4.1, 4.3, 7.3 M11)
- **Dependencies:** `M7`, `M8`, `M9`, `M10`. **Reconcile `SPEC.md` §3.5 & §3.4 order/expiry/damaged-restock rules first.**
- **Key Files:**
  - `src/lib/domain/{orders,order-state}.ts`
  - `src/pages/zamowienie/[token].astro`, `src/pages/api/v1/orders/[token].ts`
  - `src/pages/api/v1/webhooks/payments.ts` (behind `FakePaymentProvider` until M12)
  - `scripts/check-invariants.ts` (nightly reconcile cron wiring)
- **Ordered Steps:**
  - [x] Implement `orders` + `order_items` creation from active hold (`counters` atomic increment in batch, `PYC-YYYY-NNNN`), generating 128-bit base64url buyer token (SHA-256 hash stored).
  - [x] Implement SQL-guarded `order-state.ts` & `orders.ts` transitions (`pending_payment`, `paid`, `expired`, `packed`, `shipped`, `delivered`, `cancelled`, `refund_required`, `refunded`) including late-payment stock re-acquisition (`expired -> paid` or `expired -> refund_required`) and damaged-item non-restock (`sold -= qty; stock_adjustment -= qty`) exclusively inside `src/lib/domain/inventory.ts`.
  - [x] Queue outbox emails in the same D1 batch as state transitions (`order_confirmation`, `order_shipped`, `order_cancelled`, `order_refunded`, `owner_new_order`, `owner_refund_required`).
  - [x] Build `/zamowienie/[token]` and `GET /api/v1/orders/[token]` (`noindex`, `no-store`, `Referrer-Policy: no-referrer`, masked PII, rate limited `30/min` per `ip_hash`), wire `POST /api/v1/checkout` + `POST /api/v1/webhooks/payments` (disabled in `production`), and add admin fulfilment controls on `/admin/orders/[id]`.
  - [x] Wire daily `03:00 UTC` reconcile job in `src/worker/scheduled.ts` calling `checkInventoryInvariants` (`I1`–`I4`) and firing secondary alert + owner email on mismatch.
- **Verification & Acceptance Gate:**
  - [x] End-to-end checkout -> payment webhook -> pack -> ship -> deliver -> masked status page flow runs with `FakePaymentProvider` (`inventory.ts` branch coverage **`94.33%`**, `100%` stmts/funcs/lines; `astro check` 185 files, `0` errors / `0` warnings / `0` hints).
  - [x] Automated scenario suite (`25/25` real `workerd` D1 integration tests) passes with zero invariant drift across: happy path, duplicate webhook event, out-of-order failure after paid, late payment with stock, late payment without stock (`refund_required` + owner alert -> `refunded`), cancel with restock, cancel damaged without restock, and nightly `03:00 UTC` reconcile.
  - [x] Unit (`84/84`) and Playwright E2E (`39/39`) green; every state change writes an `audit_log` row and queues each email at most once (`dedupe_key`).

---

### Wave 4 — Deferred Planning Gates & Integrations (`G1`–`G3`)

> Each gate **starts with a dedicated planning session that updates `SPEC.md`** before any implementation begins. All three are launch blockers (`M12` + `M13` manual flow + `M14`).

#### `G1, M12`: Payments (Launch Blocker)
- **Goal & Spec Refs:** Select Polish-compatible payment provider (BLIK, cards, Apple/Google Pay, Przelewy24) within 0 PLN fixed budget, update `SPEC.md` §4.1/§5.5/§5.6, and swap out `FakePaymentProvider`. (`SPEC.md` §§1.1 D20, 4.1, 5.5, 5.6, 7.3 M12, 8)
- **Dependencies:** `M11`.
- **Key Files:** `src/lib/adapters/payments/{stripe,index,types}.ts`, `src/pages/api/v1/{checkout,webhooks/payments}.ts`, `src/pages/api/admin/orders/[id].ts`, `src/lib/security/{env,csp}.ts`, `src/lib/domain/{inventory,orders}.ts`, `src/components/islands/CheckoutForm.tsx`, `src/pages/zamowienie/[token].astro`.
- **Ordered Steps:**
  - [x] **Gate `G1` Planning:** Selected **Stripe Poland** (`0 PLN/mo`, `0 PLN` setup; EEA cards + Apple/Google Pay `~1.5% + 1.00 PLN`, BLIK `~1.6%–1.9% + 1.00 PLN`, Przelewy24 `~1.9% + 1.00 PLN`), **Hosted Checkout redirect** (`checkout.stripe.com`, PCI `SAQ A`, zero `js.stripe.com`), methods `card`/`blik`/`p24` (`PLN`, `locale=pl`), manual JDG invoicing (inFakt). Updated `SPEC.md` §§1.1 D20, 4.1, 5.5, 5.6, and 8.
  - [x] Implemented zero-dependency `StripePaymentProvider` (`fetch` + Web Crypto HMAC-SHA-256 + `300s` tolerance + multi-`v1` rotation + `card`/`blik`/`p24` + `expires_at` >= 31m + itemized `line_items` + `Idempotency-Key` + `payment_intent` refund resolution), `createPaymentProvider` factory with strict env guards (`sk_live_` required in prod, refused in staging), and canonical `src/lib/security/csp.ts`.
  - [x] Added `extendReservationHoldOnce` in `src/lib/domain/inventory.ts` (triggered once only on external hosted redirects, `now + 32 min`), API status/amount confirmation before `payment_events` insert, async P24 `payment_status === 'paid'` guard, `charge.refunded` `metadata.order_id` fallback, admin Stripe refund trigger, redirect/cancelled notice in `CheckoutForm.tsx`, and `pending_payment` refresh banner on `/zamowienie/[token]`.
  - [x] **Owner cloud finish (Stripe staging sandbox):** Configured `STRIPE_SECRET_KEY` (`sk_test_...`) and `STRIPE_WEBHOOK_SECRET` (`whsec_...`) as staging Worker secrets, synced Sanity `Drop #01 — Test Stripe` into staging D1, and verified end-to-end live Stripe Sandbox Checkout + signed webhook (`PYC-2026-0003`, `114,99 zł`, status `paid` in staging D1; live `sk_live_` keys in `M19`).
- **Verification & Acceptance Gate:**
  - [x] Blocking Vitest unit (`93/93`) + real `workerd` D1 integration (`28/28`) suites pass: valid/invalid/rotated signatures, oversized payload, async P24 unpaid->succeeded, API `unconfirmed` rejection, replay/duplicate, out-of-order failure, amount mismatch, one-time hold extension + retry session, late payment with/without stock, both Stripe refund paths (admin API + `charge.refunded` webhook), and `I1`–`I4` invariants OK.
  - [x] `astro check` (`190` files, `0` errors / `0` warnings / `0` hints), `inventory.ts` branch coverage **`94.54%`** (`100%` stmts/funcs/lines), Playwright E2E green (`38/39` initial + `6/6` `m3-home.spec.ts` rerun), home transitive JS **`28.31 KB` gz** (`<= 70 KB`), CSS **`8.37 KB` gz** (`<= 25 KB`).

#### `G2, M13`: Shipping (Launch Blocker for Manual Flow)
- **Goal & Spec Refs:** Finalize InPost Paczkomat (+ Courier) price table with `XS` Mini Paczka gating and free Paczkomat `>= 200 zł`, integrate lazy Geowidget v5 locker map modal in `/kasa`, and polish manual label/tracking workflow in `/admin`. (`SPEC.md` §§1.1 D21, 4.2, 5.5, 7.3 M13, 8, Appendix A `[V20]`, Appendix B `#9`)
- **Dependencies:** `M11`.
- **Key Files:** `migrations/0004_parcel_size_xs.sql`, `src/lib/domain/shipping.ts`, `src/lib/adapters/shipping/inpost.ts`, `src/lib/security/csp.ts`, `src/components/islands/CheckoutForm.tsx`, `src/components/admin/AdminOrderDetailView.astro`, `src/pages/zamowienie/[token].astro`.
- **Ordered Steps:**
  - [x] **Gate `G2` Planning:** Verified `[V20]` (InPost Geowidget v5, 2026 Mini `XS` / `A` / `B` / `C` dimensions & retail rates, phone requirement). Locked server flat rates (`XS: 11,99/14,99`, `A: 16,99/19,99`, `B: 18,99/22,99`, `C: 20,99/25,99`), automatic `XS -> A` gating by dimensions & `3000 g` total weight cap, and free InPost Paczkomat `>= 200,00 zł` (`20_000` minor). Updated `SPEC.md`.
  - [x] Added additive D1 migration `migrations/0004_parcel_size_xs.sql`, updated Drizzle/Sanity/CMS schemas (`XS`/`A`/`B`/`C`), widened `fixtures.ts` (`prod-prezent-crash` -> `XS`), added lazy Geowidget v5 `<dialog>` picker with fallback presets (`PUBLIC_INPOST_GEOWIDGET_ID`), scoped Geowidget CSP hosts strictly to `/kasa`, persisted `lockerAddress` in `orders.shipping_data`, and added carrier-ready copy block + InPost tracking links in `/admin/orders/[id]` and `/zamowienie/[token]`.
  - [x] **Owner setup (live Geowidget map):** Configured domain-scoped `PUBLIC_INPOST_GEOWIDGET_ID` in GitHub Actions variables for staging and passed it into `Build for staging` in `.github/workflows/deploy-staging.yml`.
- **Verification & Acceptance Gate:**
  - [x] `pnpm db:migrate:local` applied `0004_parcel_size_xs.sql` cleanly; `pnpm check:invariants` `I1`–`I4` OK.
  - [x] `astro check` (`194` files, `0` errors/warnings/hints), `101/101` unit tests, `29/29` `workerd` D1 integration tests (incl. `XS` rate, `XS+A -> A` bump, free Paczkomat `>= 200 zł`, `lockerAddress`, `carrierCopyText`), `inventory.ts` branch coverage **`93.75%`** (`100%` stmts/funcs/lines), and **`40/40`** Playwright E2E tests (axe WCAG 2.1 AA at `360px`, zero overflow, focus restore, `/` never loads `geowidget.inpost.pl`). Home JS **`28.70 KB` gz** (`<= 70 KB`), CSS **`8.47 KB` gz** (`<= 25 KB`).

#### `G3, M14`: Legal and compliance pack (Launch Blocker)
- **Goal & Spec Refs:** Complete Polish e-commerce legal/tax compliance with qualified review/primary sources and implement all required pages, checkout disclosures, consent gates, and retention rules. (`SPEC.md` §§0.2, 3.2, 3.8, 5.7, 5.8, 6.4, 7.3 M14, 8)
- **Dependencies:** `M4`, `M9`, `M11`.
- **Key Files:** `migrations/0005_order_consent_version.sql`, `src/db/schema.ts`, `src/lib/domain/{legal,orders,waitlist}.ts`, `src/worker/scheduled.ts`, `src/pages/api/v1/checkout.ts`, `src/i18n/{legal-pl,pl}.ts`, `src/components/sections/{LegalStub,ProductChapter,SiteFooter}.astro`, `src/layouts/BaseLayout.astro`, `src/pages/produkty/[slug].astro`, `src/components/islands/{CheckoutForm,WaitlistForm}.tsx`.
- **Ordered Steps:**
  - [x] **Gate `G3` Planning:** Locked all 4 decisions in `SPEC.md` §5.8 (`LEGAL_CONSENT_VERSION = '2026-12-21-v1'`): strictly necessary cookies/storage only (zero analytics/marketing scripts in v1, no cookie popup), consumer receipts on `/kasa` with manual VAT invoice via email/inFakt, 14-day withdrawal + 2-year non-conformity warranty + model withdrawal form, GPSR (EU 2023/988) PLA + `10 × 2 mm` magnet warnings, processor list (incl. Resend US metadata / EU SCCs), and automated daily retention periods.
  - [x] Published full Polish legal templates (`/regulamin`, `/polityka-prywatnosci`, `/cookies`, `/dostawa-i-zwroty`), updated `SiteFooter`/`BaseLayout` strictly-necessary notice linking to `/cookies`, added `migrations/0005_order_consent_version.sql`, enforced `acceptedTerms: z.literal(true)` + `"Zamawiam z obowiązkiem zapłaty"` CTA on `/kasa`, recorded `consent_version` on both orders & waitlist, updated GPSR safety blocks on `/produkty/[slug]` & `ProductChapter`, and enabled `runDataRetentionCleanup` in daily `03:00 UTC` cron.
  - [ ] **Owner pre-launch step (before `M19`):** Replace all `[UZUPEŁNIJ: ...]` placeholders in `src/i18n/legal-pl.ts` (JDG legal name, NIP, optional REGON, registered & returns address, support email, external design license notes if any) and have an accountant/lawyer review the final documents before real sales.
- **Verification & Acceptance Gate:**
  - [x] `pnpm db:migrate:local` applied `0005_order_consent_version.sql`; `pnpm check:invariants` `I1`–`I4` OK.
  - [x] `check-contrast` (`20/20` AA pairs, fonts `49,076` B `<= 61,440` B), `astro check` (`199` files, `0` errors/warnings/hints), `104/104` unit tests, `32/32` `workerd` D1 integration tests (incl. order PII anonymization `> 6y` preserving `I4` + unreferenced hold/outbox/waitlist/payment_events/audit_log cleanup + `03:00 UTC` cron), `inventory.ts` branch coverage **`93.75%`** (`100%` stmts/funcs/lines), **`43/43`** Playwright E2E tests (all 4 legal pages axe WCAG 2.1 AA clean at `360px` with keyboard-scrollable tables, GPSR + magnet warnings, `"Zamawiam z obowiązkiem zapłaty"`, unchecked terms blocking, `400 VALIDATION_FAILED` API guard, zero analytics scripts), Home JS **`29.31 KB` gz** (`<= 70 KB`), CSS **`8.69 KB` gz** (`<= 25 KB`), `LEGAL_LEAKED_TO_CLIENT=false`.

---

### Wave 5 — Hardening, Verification & Production Launch

#### `M15`: Security hardening
- **Goal & Spec Refs:** Enforce strict CSP, tune rate limits from staging data, run full threat-model walkthrough, and verify secret isolation/rotation. (`SPEC.md` §§5.1–5.6, 6.3, 7.3 M15, Appendix A `[V17]`)
- **Dependencies:** `M12`, `M13`, `M14`.
- **Key Files:** `public/_headers`, `src/lib/security/{csp,astro-csp-headers,env}.ts`, `src/middleware.ts`, `src/lib/adapters/rate-limit.ts`, `src/pages/api/health.ts`, `astro.config.mjs`, `.github/workflows/deploy-staging.yml`, `tests/unit/m15-security-hardening.test.ts`, `tests/e2e/m15-security-headers.spec.ts`.
- **Ordered Steps:**
  - [x] Replaced `<meta>`-only CSP consideration (`[V17]`) with **enforced HTTP header CSP** across both static assets (`astro-csp-headers.ts` SHA-256 hashing into `_headers`, `CSP_UPGRADE_INSECURE=1` in staging CI) and SSR HTML/APIs (`src/middleware.ts` Web Crypto SHA-256 hashing; `API_CSP_HEADER` = `default-src 'none'; frame-ancestors 'none'`). Zero `'unsafe-inline'` or `'unsafe-eval'` in `script-src`; `<style>` tags hash-locked under `style-src-elem`; `style-src-attr 'unsafe-inline'` for LQIP attributes; Geowidget v5 scoped strictly to `/kasa`.
  - [x] Configured HSTS ramp (`Strict-Transport-Security: max-age=300` on HTTPS, to raise to `31536000` after a clean prod week), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` on token/admin routes, `Permissions-Policy`, `COOP: same-origin-allow-popups` on `/kasa`, and `X-Robots-Tag: noindex, nofollow` on transactional/API/admin routes.
  - [x] Added `enforceHealthRateLimit` (`60/min` per daily IP hash) to `/api/health`; enforced `SESSION_HMAC_SECRET !== IP_HMAC_SECRET` and `>= 32`-char lengths in `production` inside `resolveReservationSecrets()`.
  - [x] Added secret-separation, key-rotation, `PUBLIC_` exposure, PII log-redaction, body-cap (`413`), content-type (`415`), and cross-origin (`403`) abuse tests; verified `pnpm audit --audit-level=high` clean (`0` high/critical; `4` moderate dev/build-only transitive advisories).
  - [x] **Post-deploy owner check:** Verified live SecurityHeaders.com scan on staging (`https://pycshop-staging.krepiec15.workers.dev`) — grade **A** (`2026-12-21`; all 5 headers green, HSTS `max-age=300` intentional ramp for prod week 1).
- **Verification & Acceptance Gate:**
  - [x] `check-contrast` (`20/20` AA pairs, fonts `49,076` B), `astro check` (`203` files, `0` errors/warnings/hints), `eslint .` & `prettier --check .` clean, **`109/109`** unit tests, **`32/32`** `workerd` D1 integration tests, `pnpm check:invariants` `I1`–`I4` OK, `inventory.ts` coverage **`93.75%` branches** (`100%` stmts/funcs/lines), `pnpm audit --audit-level=high` exit 0, **`46/46`** Playwright E2E tests (`45/46` full run + `3/3` `m15-security-headers.spec.ts` after `client:idle` hydration wait — **zero browser CSP violations** across `/`, `/produkty/mikolaj-crash`, `/regulamin`, `/kasa` + InPost modal, `/zamowienie/...`, `/lista/potwierdz`), Home JS **`29.31 KB` gz** (`<= 70 KB`), CSS **`8.69 KB` gz** (`<= 25 KB`).

#### `M16`: Backups, alerts, and runbook
- **Goal & Spec Refs:** Implement encrypted nightly D1 backups, uptime & business alerting (with non-email fallback), perform a timed restore drill, and finalize the drop-day runbook. (`SPEC.md` §§6.2, 6.4–6.6, 7.3 M16, Appendix A `[V15]`, `[V19]`)
- **Dependencies:** `M5`, `M11`.
- **Key Files:** `.github/workflows/nightly-backup.yml`, `scripts/{export-d1,backup-restore-drill}.ts`, `src/lib/security/backup-crypto.ts`, `src/lib/domain/ops-alerts.ts`, `src/worker/scheduled.ts`, `src/pages/api/admin/test-alert.ts`, `src/pages/admin/index.astro`, `src/components/admin/AdminDashboardView.astro`, `RUNBOOK.md`, `README.md`.
- **Ordered Steps:**
  - [x] Verified `[V19]` (Cloudflare R2 Free: `10 GB-mo`, `1M` Class A, `10M` Class B, `$0` egress) and `[V15]` (UptimeRobot Free: `50` monitors, `5-min`, HTTPS + keyword `"ok":true`, email/push, commercial use OK). Updated `SPEC.md`.
  - [x] Implemented `.github/workflows/nightly-backup.yml` (`02:30 UTC` + `workflow_dispatch`, D1 HTTP Export API via `scripts/export-d1.ts`, `age` encryption, immediate plaintext shred, `60`-day encrypted `.sql.age` artifact, failure webhook) + zero-dep Web Crypto backup envelope (`backup-crypto.ts`).
  - [x] Added `src/lib/domain/ops-alerts.ts` (`evaluateHoldExpiryRate` every 15 min & `evaluateFreeTierUsage` weekly Monday `03:00 UTC`), wired into `scheduled.ts`, and added 1-click CSRF-guarded `"Wyślij testowy alert"` (`POST /api/admin/test-alert` + audit log) on `/admin`.
  - [x] Executed real **timed restore drill** (`pnpm backup:drill`): `14` tables, `26` rows, `14,455` B → `19,759` B encrypted (`webcrypto-rsa-oaep-aes-gcm`), restored in **`121 ms`** (RTO target `<= 2 h`), `0` FK violations, `I1`–`I4` OK.
  - [x] Wrote complete operator guide in [RUNBOOK.md](./RUNBOOK.md) (age setup, pre-migration backups, Time Travel & `.sql.age` recovery, monthly Sanity export, UptimeRobot setup, break-glass Access recovery, drop-day checklist & incident table) and linked from `README.md`.
  - [ ] **Owner cloud setup (before `M19`):** Add `BACKUP_AGE_PUBLIC_KEY` secret (from offline `age-keygen`), configure UptimeRobot Free monitors (`/` + `/api/health` keyword `"ok":true`), set `OWNER_ALERT_WEBHOOK_URL`, and click `"Wyślij testowy alert"` in `/admin`.
- **Verification & Acceptance Gate:**
  - [x] `check-contrast` (`20/20` AA pairs, fonts `49,076` B), `astro check` (`210` files, `0` errors/warnings/hints), `eslint .` & `prettier --check .` clean, **`112/112`** unit tests, **`34/34`** `workerd` D1 integration tests (incl. hold-expiry spike, 70% free-tier quota warning, deduped cron alerts), `pnpm check:invariants` `I1`–`I4` OK, `inventory.ts` coverage **`93.75%` branches** (`100%` stmts/funcs/lines), **`46/46`** Playwright E2E tests, Home JS **`29.42 KB` gz** (`<= 70 KB`), CSS **`8.69 KB` gz** (`<= 25 KB`).

#### `M17`: Performance and accessibility pass on real devices
- **Goal & Spec Refs:** Switch Lighthouse CI to blocking, complete full screen-reader and low-end mobile verification, and lock all §2.6/§2.10 budgets. (`SPEC.md` §§2.5–2.10, 2.12, 6.3, 7.3 M17)
- **Dependencies:** `M4`, `M8`, `M10`.
- **Key Files:** `scripts/check-budgets.ts`, `.lighthouserc.json`, `.github/workflows/ci.yml`, `src/styles/motion.css`, `tests/e2e/m17-perf-a11y.spec.ts`, `docs/M17-QA-CHECKLIST.md`, `package.json`, `README.md`.
- **Ordered Steps:**
  - [x] Added zero-dependency blocking bundle & transfer budget gate (`pnpm check:budgets`, `scripts/check-budgets.ts`) and blocking Lighthouse CI config (`.lighthouserc.json`: Perf `>= 0.9`, A11y `1.0`, BP `>= 0.95`, SEO `1.0`, CLS `<= 0.02`, LCP `<= 2000 ms`) wired into `.github/workflows/ci.yml`.
  - [x] Fixed real mobile 4x-CPU **CLS `0.0412` → `<= 0.02`** defect caught by `m17-perf-a11y.spec.ts` by reserving `.pyc-reel-frame` sticky geometry from first paint for `html.js` under `prefers-reduced-motion: no-preference` and `min-height: 600px` in `src/styles/motion.css` (keeping no-JS, reduced-motion, and `< 600 px` height in plain vertical flow).
  - [x] Verified full automated Playwright + CDP suite (`m17-perf-a11y.spec.ts`): 4x CPU throttled mobile scroll (`CLS <= 0.02`, `LCP <= 2000 ms`, frame `<= 300 px`, `0` idle running animations), `< 600 px` / `200%` zoom sticky fallback, WCAG 1.4.12 text-spacing override (CSP-safe element styles), `44 px` minimum touch targets at `360 px`, and all `12` templates (`lang="pl"`, single `<main>`/`<header>`/`<footer>`/`<h1>`, skip link, axe WCAG 2.1 AA).
  - [ ] **Owner real-device sign-off (before `M19`):** Complete the ~10-minute manual checklist in [docs/M17-QA-CHECKLIST.md](./docs/M17-QA-CHECKLIST.md) (NVDA, VoiceOver, mid-range Android phone).
- **Verification & Acceptance Gate:**
  - [x] `pnpm check:budgets`: Home JS **`29.42 KB` gz** (`<= 70 KB`), CSS **`8.69 KB` gz** (`<= 25 KB`), `reel.ts` **`1.74 KB` gz** (`<= 4 KB`), `GalleryViewer` **`1.83 KB` gz** (`<= 10 KB`, lazy-loaded), fonts **`2` files / `47.93 KB`** (`<= 60 KB`), Hero **`0.80 KB`** (`<= 150 KB`), initial transfer **`98.23 KB`** (`<= 500 KB`).
  - [x] `astro check` (`212` files, `0` errors/warnings/hints), `eslint .` & `prettier --check .` clean, **`112/112`** unit tests, **`34/34`** `workerd` D1 integration tests, `pnpm check:invariants` `I1`–`I4` OK, **`51/51`** Playwright E2E tests passed.

#### `M18`: Load test and dress rehearsal
- **Goal & Spec Refs:** Rehearse a realistic 100-user drop opening via k6 and run a live-like staging drop with 5–10 testers using the full §6.6 runbook. (`SPEC.md` §§1.2, 6.3, 6.6, 7.3 M18)
- **Dependencies:** `M12`, `M13`, `M15`, `M16`, `M17`.
- **Key Files:** `tests/load/drop-rehearsal.k6.js`, `scripts/load-test-drop.ts`, `docs/M18-DRESS-REHEARSAL.md`, `eslint.config.mjs`, `package.json`, `README.md`.
- **Ordered Steps:**
  - [x] Wrote Grafana k6 load test script (`tests/load/drop-rehearsal.k6.js`) and zero-dep Node 24 100-VU concurrent drop-opening runner (`pnpm test:load`, `scripts/load-test-drop.ts`).
  - [x] Executed live 100-VU drop-opening load test (`24` units / `8` variants): **`24` holds won**, **`76` clean `409` sold-out**, **`24` orders completed**, **`totalSold=24` / `totalReserved=0`**, **`0%` unexpected errors (`0/624`)**, **`I1`–`I4` OK**; latencies p95 `/` **`130.1 ms`**, `/api/v1/drop` **`211.0 ms`**, `/api/v1/stock` **`347.2 ms`**, `/api/v1/reservations` **`407.3 ms`**, `/api/v1/checkout` **`412.3 ms`**.
  - [x] Free-tier extrapolation (15-min hot drop, 100 polling buyers): **`12,524 / 100,000` Worker reqs (`12.5%`)**, **`237,956 / 5M` D1 reads (`4.8%`)**, **`384 / 100k` D1 writes (`0.4%`)** — comfortably fits Free tier.
  - [x] Wrote human staging dress-rehearsal playbook in [docs/M18-DRESS-REHEARSAL.md](./docs/M18-DRESS-REHEARSAL.md).
  - [ ] **Owner rehearsal (before `M19`):** Run one staging rehearsal drop with 5–10 friends using Stripe Sandbox cards/BLIK following `docs/M18-DRESS-REHEARSAL.md`.
- **Verification & Acceptance Gate:**
  - [x] Zero oversells (`check-invariants` clean), error rate `0%` (`< 1%`), p95 latency targets met and recorded in `docs/M18-DRESS-REHEARSAL.md`, free-tier extrapolation verified (`fitsFreeTier: true`).

#### `M19`: Production launch
- **Goal & Spec Refs:** Provision production domain/DNS (`pyclab.pl`), Access policy, production secrets & migrations, soft-launch waitlist, monitor the first live drop, and capture post-mortem notes. (`SPEC.md` §§6.1–6.2, 6.6, 7.3 M19)
- **Brand Decision (resolved):** Customer-facing storefront rebranded from `pycshop` to **`pyclab`** (`https://pyclab.pl`, registered on VH.pl, DNS delegated to Cloudflare). Monogram `P`, order prefix `PYC-2026-0001`, repo `Pycio94/pycshop`, and staging resource names stay untouched.
- **Launch Mode Decision (resolved `2026-12-22`):** Initial live launch runs in reversible **hand-to-hand direct-contact mode** (`PUBLIC_DIRECT_CONTACT_MODE=1`, `PUBLIC_CONTACT_EMAIL=kontakt@pyclab.pl`): live drop products, prices, and stock badges stay visible; the primary `"Zamów / zapytaj"` button opens `DirectOrderDialog` (`POST /api/v1/inquiries` → Resend email via `email_outbox`); the `kontakt@pyclab.pl` link below the button and inside the modal stays a pre-filled `mailto:` shortcut; cart UI is hidden; and `/kasa` displays the direct-order card (verified live on desktop & mobile `2026-12-22`). Flip `PUBLIC_DIRECT_CONTACT_MODE=0` in GitHub `production` vars when ready to activate Stripe Live.
- **Dependencies:** `M14`, `M18`.
- **Ordered Steps:**
  - [x] Rebrand customer-facing UI copy, legal templates, email templates, fixtures, payment descriptions, and dev sender defaults from `pycshop` to `pyclab` (`kontakt@pyclab.pl`); point production Worker/D1 bindings in `cloudflare.config.ts` to `pyclab` / `pyclab-prod`.
  - [x] Add `.github/workflows/promote-production.yml` (`PROMOTE` guard, fast-forward `production` to `main`) and `.github/workflows/deploy-production.yml` (required config check, live-drop deploy freeze, pre-migration `age` backup, published-only build + `check:budgets`, migrations, catalog sync, deploy, smoke test + invariants, failure webhook).
  - [x] Author [`docs/M19-LAUNCH-CHECKLIST.md`](./docs/M19-LAUNCH-CHECKLIST.md) tailored to `pyclab.pl` and [`docs/DROP-MANAGEMENT-GUIDE.md`](./docs/DROP-MANAGEMENT-GUIDE.md).
  - [x] Provision live `pyclab.pl` DNS, SSL/TLS, Email Routing (`kontakt@pyclab.pl`), Resend DKIM/SPF/DMARC, `pyclab-prod` EU D1, Cloudflare Access, Turnstile, InPost Geowidget, `age` v1.4.0 backup keys, and complete JDG seller details in `src/i18n/legal-pl.ts`.
  - [x] Add reversible `PUBLIC_DIRECT_CONTACT_MODE` hand-to-hand mode (default `'1'` in `deploy-production.yml`, `'0'`/unset in local/CI/staging).
  - [x] Promote & deploy latest `main` (ships cache fix `15affc8`, built-in Resend inquiry modal `ddd6b4c`, and pre-filled `mailto:` shortcut `f2d2e7d`), verify SecurityHeaders.com Grade A and 2 UptimeRobot Free monitors (`/` + `/api/health`), and verify direct-contact ordering live on desktop & mobile (`2026-12-22`).
  - [ ] *(Deferred)* Have an accountant/lawyer review `/regulamin`, `/polityka-prywatnosci`, `/cookies`, and `/dostawa-i-zwroty` before opening paid online checkout.
  - [ ] *(Deferred)* Enable Stripe Poland Live Mode (`sk_live_` + `whsec_`) and set `PUBLIC_DIRECT_CONTACT_MODE=0` when moving from hand-to-hand to online checkout.
  - [ ] *(Post-launch)* After 7 clean days (`~2026-12-29`), ramp HSTS `300 -> 31536000`; on `T+1d` after Drop #01, run `check-invariants` and append retrospective notes to `SPEC.md`.
- **Verification & Acceptance Gate:**
  - [x] Hand-to-hand v1 launch live at `https://pyclab.pl` and verified on desktop & mobile (`2026-12-22`); post-drop retrospective & Stripe Live online checkout remain deferred.
- **Post-launch UI Upgrade (`2026-12-22`):** Decoupled static Split Hero (`1A` per-drop optional `coverPhoto`/`coverVideo` fallback to `siteSettings.heroCoverPhoto`, `2A` static split layout, `6A` poster-first silent loop video up to `10 s` / `11 s` tolerance & `6 MB`) and single-column Picture-First product cards on both `/` and `/produkty/[slug]` (`3B` Lead Photo → Description → Ordering → Inline Thumbnail Gallery, `4A` inline lead-photo swap + click-to-lightbox, `5A` applied to product detail pages too; zero changes to ordering/inventory/API logic).

---

## 6. Volatile Facts (`[V1]`–`[V20]`) Verification Schedule

Verify each tag against official documentation in its assigned milestone, update `SPEC.md` text with confirmed numbers/constraints, and remove the `[V#]` tag.

| Target Milestone | Tags | Scope |
| --- | --- | --- |
| `M0` | `V1`–`V6`, `V11`, `V12`, `V16`, `V17` | Workers/D1/Rate-Limit/Access Free limits & commercial terms, `@astrojs/cloudflare` D1 + `scheduled`, D1 `batch()`, browser support, package versions/pnpm release-age, GitHub Actions private limits, Astro CSP & `_headers` |
| `M2` | `V7`, `V18` | Sanity Free limits, commercial terms, EU region, MFA, webhooks, image CDN (`auto=format`, LQIP, video range requests) |
| `M9` | `V8` | Resend Free daily/monthly caps, batch endpoint, EU region, domain limits, Brevo fallback |
| `M10` | `V9`, `V10` | Turnstile limits/cookies; Cloudflare Access Free user cap, IdPs, MFA, JWT verification |
| `M13` (`G2`) | `V20` | InPost Geowidget token/terms, A/B/C parcel dimensions, phone requirement, API access |
| `M16` | `V19` | Cloudflare R2 free storage/operations/egress quotas (for backups & optional video offload) |

---

## 7. Reusable SDD Per-Milestone Definition of Done

Copy/check before closing **any** milestone (`M0`–`M19`):

- [ ] Pre-milestone `[V#]` checks and Section 3.2 `SPEC.md` reconciliations completed first.
- [ ] All milestone acceptance criteria automated and passing (`pnpm check`, `pnpm test:e2e`, `check-invariants` where applicable).
- [ ] Accessibility (`axe-core`, keyboard, contrast) and performance budgets (`SPEC.md` §2.6) remain green.
- [ ] Security rules (`SPEC.md` §5: Zod edge validation, zero secrets in code/bundle, headers, parameterized Drizzle) verified.
- [ ] No unresolved `[V#]` left in touched areas.
- [ ] `SPEC.md` (progress table + any decision updates), `PLAN.md`, and `README.md` updated in the same change.
- [ ] Verified live on the staging URL by the owner.
