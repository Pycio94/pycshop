# pycshop: Project and Architecture Specification

> Working title: **pycshop**. A portfolio of 3D prints with a minimalist, drop-based online store.

| Field | Value |
| --- | --- |
| Status | Draft v0.1. Source of truth for implementation |
| Date | 2026-12-16 |
| Audience | The maker (sole owner, developer, and operator) and AI coding assistants |
| Site language | Polish (UI copy). Code, identifiers, CMS field names, and this document are in English |
| In scope | Everything below except payments and legal/compliance |
| Deliberately deferred | **Payments** and **legal/compliance** (section 8). Only the technical hooks for them are specified here |
| Verification state | Volatile external facts (prices, quotas, versions, browser support) are written from memory and tagged `[V#]`. They are **not verified yet** (Appendix A) |

## How to use this document

1. This file is the single source of truth. If code and spec disagree, fix one of them in the same change.
2. Work happens one milestone at a time (section 7). One request equals one milestone, or one clearly bounded step of it. Stop when its acceptance criteria pass, then update the progress table.
3. Tags used in the text:
   - **DEFERRED**: intentionally postponed to a later planning session. Only the interface or hook is specified here.
   - **`[V#]`**: a volatile external fact written from memory and not yet verified. Appendix A lists every one. Verify against official documentation in M0, fix the text, and remove the tag.
   - **D#**: an architectural decision with its reason (section 1.1). Change it only by editing this file.
4. Terms are explained in plain language where they first appear. See also the glossary (section 10).

## Contents

0. Summary, inputs, non-goals, principles
1. Technology stack
2. Frontend architecture
3. Backend and database architecture
4. Payments, shipping, and communication
5. Security and compliance
6. Infrastructure, environments, and quality
7. Implementation plan (milestones)
8. Deferred work register
9. Risk register
10. Glossary
- Appendix A: Facts to verify
- Appendix B: Open questions for the owner
- Appendix C: Sample catalog (demo fixtures)

---

## 0. Summary

### 0.1 What we are building

A fast, minimal website with two faces:

- **Portfolio and archive.** A permanent record of past projects and past drops.
- **Drop store.** Every few weeks a small, limited lineup (a few designs, a few units each) opens for sale at a set time. It sells until it is gone or the window ends. Then the lineup is swapped for the next one.

Between drops the site shows the archive, a countdown to the next drop, and a waitlist signup.

**Architecture in one paragraph.** Pages are prepared in advance (static) and served from Cloudflare's free global edge, so they load instantly and cost nothing per visit. Only the shopping actions (live stock, holding a piece during checkout, orders, waitlist) run on a small server layer that talks to one SQLite-compatible database (D1). Descriptions, photos, and the drop schedule are edited in a hosted CMS (Sanity). An owner-only admin area, protected by Cloudflare Access, handles orders, stock corrections, and emergency switches. The database itself refuses to sell more pieces than exist. Payments and legal topics plug in later through prepared interfaces.

### 0.2 Confirmed inputs

| Topic | Owner answer | Consequence |
| --- | --- | --- |
| Drop size | Up to about 20 pieces per drop; about 100 people online at opening | No waiting room or virtual queue. Protect against bots and double-selling, not against huge crowds |
| Product style (sample) | Flat multi-color PLA decorative window, fridge, and wall reliefs (about 60 to 185 mm, e.g. the MakerWorld *Window Clapper* style: optional 10×2 mm magnet pocket vs. flat back for tape, standard and 150% sizes; Appendix C) | Lightweight flat pieces fit InPost parcel size `A`. Variants cover size, mounting option, and colorway. G3 product safety must cover small-magnet and non-toy warnings. MakerWorld items are demo fixtures only; commercial sales require original or commercially licensed designs |
| Visual direction | Cool tactile Neumorphism: porcelain-lavender surfaces (`#ECEFF7`, `#F6F8FC`, `#E2E7F2`), deep midnight-indigo ink (`#16182E`), cobalt-indigo accent (`#4338CA`), self-hosted `Plus Jakarta Sans Variable` (`49 KB`, `latin` + `latin-ext`) | Static embossed/inset shadows (never animated). All text and interactive border/focus pairs verified `>= 4.5:1` / `>= 3:1` WCAG 2.1 AA by `scripts/check-contrast.ts` |
| Fulfilment | Ready stock, limited editions; several units per design; optional color or size variants | Stock is a counter per variant. No made-to-order or pre-order flow in v1 |
| Market | Poland only; Polish site; PLN | One language, one currency, domestic shipping. Internationalization is deferred, but all UI text lives in one dictionary |
| Business | Registered sole proprietorship (JDG), VAT payer | Prices are stored as final (gross) amounts. VAT and invoicing details are DEFERRED |
| 3D viewer | No. Photos and short videos only | No model pipeline. The media budget goes to images and video |
| Budget | 0 PLN per month fixed. Free tiers only | Every service needs a free plan that allows commercial use (Cloudflare Workers Free & Sanity Free verified; Resend to verify `[V8]`). The only unavoidable cost is the yearly domain name |
| Deferred | Payments, legal and compliance | Section 8 |

### 0.3 Non-goals for v1

User accounts and login for buyers; multiple languages or currencies; international shipping; discount codes and gift cards; subscriptions; reviews; interactive 3D viewer; made-to-order or custom commissions; wishlists; native mobile app; dark mode; virtual waiting room. Possible later ideas are tracked at the end of section 7.

### 0.4 Guiding principles

1. **Static first.** Dynamic code only where money, stock, or personal data is involved.
2. **The server is the only authority** on prices, stock, and time. The browser is never trusted.
3. **The database enforces the rules**, not only the application code. A bug in the code must not be able to oversell.
4. **Proven, minimal technology.** Few moving parts, few dependencies, one language. This describes the code, not the look of the site.
5. **Minimal, not dull.** The design is clean and quiet, and it feels alive: each product enters the screen smoothly and photos switch smoothly. Motion always has a job (guide the eye, confirm an action). There is no sparkle, no decoration for its own sake, and nothing that strains a phone's processor or graphics chip (section 2.5).
6. **Free-tier aware.** Every limit has a known failure mode and an upgrade path (section 1.2).
7. **Progressive enhancement.** Reading works without JavaScript. Animations are an optional layer.
8. **Accessibility and motion safety by default.** WCAG 2.1 AA and `prefers-reduced-motion` are requirements, not extras.
9. **Everything external sits behind a thin adapter** (`EmailProvider`, `PaymentProvider`, shipping), so swapping a vendor is a small change.
10. **Observable from day one.** Errors, logs, and uptime are set up early.
11. **One milestone at a time**, each independently testable.

---

## 1. Technology stack

Constraints that drove the choices: zero fixed monthly cost with commercial use allowed; a first-time web developer must be able to run it alone with AI help; excellent Core Web Vitals; safe handling of limited stock.

### 1.1 Decisions

Each row has a short reason and at most one alternative.

| ID | Layer | Choice | Why this | Alternative |
| --- | --- | --- | --- | --- |
| D1 | Language | TypeScript, strict mode, everywhere (site, server code, CMS schemas, scripts) | One language end to end. Types catch money and stock mistakes early. Best AI/Copilot support | None worth considering |
| D2 | Web framework | **Astro** (`7.5`), static-first with opt-in server routes (`@astrojs/cloudflare` `15`) | Ships zero JavaScript by default, so Core Web Vitals are easy. Interactive "islands" only where needed. Small server bundle (M0 baseline ~155 KiB gzip / 587 KiB uncompressed) fits far inside the 64 MiB Workers limit. Ideal for a content-heavy portfolio | Next.js: strongest AI support, but heavier on free hosting `[V14]` |
| D3 | Interactive components | **Preact** (React-compatible API) through `@astrojs/preact`, only for islands | About 4 KB instead of about 45 KB for React. Same syntax, so AI suggestions transfer | React, if a needed library requires it |
| D4 | Styling | **Tailwind CSS** (`4.3` via `@tailwindcss/vite`) plus CSS custom properties as design tokens. Motion is hand-written CSS | Fast with AI help. Produces small static CSS. Tokens keep the minimalist look consistent | Plain CSS with Astro scoped styles |
| D5 | Animation | CSS transitions and keyframes only. A small vanilla script with one shared IntersectionObserver drives the photo reel (crossfades while the visitor scrolls, and the entrance of each new product). The gallery viewer swipes through a native scroll-snap strip. No animation library by default (the vanilla `motion` package only if a case cannot be done in CSS `[V13]`). No WebGL, canvas, particles, or scroll-linked effects in v1 | Calm, compositor-only effects keep 60 FPS, ship almost no JavaScript, and stay light on weak phones. Reduced motion is easy to honor in one place | GSAP with ScrollTrigger (heavier, worth it only for complex timelines; license check `[V13]`) |
| D6 | Hosting and runtime | **Cloudflare Workers with Static Assets**, Free plan | Static pages come from the global edge free and unlimited (up to 20k files, 25 MiB/file). The same platform gives database, bot protection, admin login, and DNS, so fewer vendors. Commercial use allowed | Netlify (not researched; verify before switching) |
| D7 | Database | **Cloudflare D1** (SQLite) with **Drizzle ORM** and `drizzle-kit` migrations | Free tier (5M reads/day, 100k writes/day, 5 GB total). Sits next to the server code. SQLite writes are serialized, which makes "last item" protection simple and provable (section 3.4) | Turso (libSQL): same SQL dialect, supports interactive transactions; separate vendor |
| D8 | Content management | **Sanity** (hosted Studio `*.sanity.studio`, Free plan) | Friendly editor for a non-developer; commercial use allowed. Image CDN (`@sanity/image-url` `2.2.0`, MIT) provides `auto=format` AVIF/WebP, hotspot/crop, and LQIP metadata. Content Lake runs on GCP EU (Belgium). The live shop does not need Sanity at runtime, because content is baked in at build time | Keystatic (git-based, no vendor limits, plainer UI) |
| D9 | Operations admin | Small custom **`/admin`** area in the same app, behind Cloudflare Access | Orders, stock, and waitlist are transactional data in D1, not content. About six pages. Access blocks strangers before app code runs `[V10]` | D1 dashboard or Drizzle Studio: no code, but awkward and risky for daily use |
| D10 | Media | Photos from the Sanity image CDN (`auto=format`, `q=75`, hotspot/crop). Short videos as compressed MP4 uploaded to Sanity (`sanity.fileAsset` supports HTTP `Range` requests) in v1; move to Cloudflare R2 if bandwidth requires `[V19]` | No image servers to run. Responsive AVIF/WebP through URL parameters | Cloudflare Images (paid) |
| D11 | Transactional email | **Resend** free plan behind an `EmailProvider` adapter, with a durable outbox table in D1 `[V8]` | Simple API, good deliverability. The adapter makes switching cheap. The daily cap matters for drop alerts (section 4.3) | Brevo (higher daily cap on its free plan `[V8]`) |
| D12 | Bot check | **Cloudflare Turnstile** (free) on waitlist signup and when starting checkout `[V9]` | Privacy-friendlier than classic CAPTCHAs. Mostly invisible to people | hCaptcha |
| D13 | Rate limiting | Two layers: a Cloudflare WAF rate-limit rule (outer shield, protects the free Worker request quota) and the Workers Rate Limiting binding (`ratelimits`) or a SQLite-backed Durable Object (inner shield) — both available on Free `[V5]` | The outer layer stops floods before they cost Worker requests (WAF rule quota on Free still to verify `[V5]`) | Upstash Redis with `@upstash/ratelimit` (external vendor) |
| D14 | Admin login | **Cloudflare Access** (free up to 50 users) in front of `/admin` and `/api/admin`. The server also validates the Access JWT `[V10]` | No passwords or login code to write and secure. Two independent checks | Better Auth or Auth.js with passkeys (more code to own) |
| D15 | Monitoring | **Sentry** (free) for errors, Workers Logs for request logs, Cloudflare Web Analytics for cookieless traffic and real-user Core Web Vitals, a free uptime monitor `[V15]` | Covers errors, performance, and downtime at 0 PLN | Workers Logs only (minimal) |
| D16 | CI/CD | **GitHub Actions** plus Cloudflare `cf` CLI (`cloudflare.config.ts`). `main` deploys to staging automatically. The `production` branch deploys to production by explicit promotion | Free (2,000 Linux min/month on private repos), scripted, repeatable. Rollback is one command | Cloudflare Workers Builds (simpler, weaker for multi-step pipelines) |
| D17 | Tooling | `pnpm` (`12`), Node.js `24` LTS, TypeScript `5.9`, ESLint, Prettier, `astro check` | Fast installs, `minimumReleaseAge: 1440` supply-chain delay | npm |
| D18 | Testing | **Vitest** (`5.1`, with `@cloudflare/vitest-plugin` for real `workerd` and D1 tests), **Playwright** (`1.66`) with axe-core, **Lighthouse CI**, **k6** for the drop rehearsal | Tests run on the same runtime as production | None needed |
| D19 | API style | Plain HTTP endpoints under `/api/v1/*` with Zod validation (not Astro Actions) | Explicit status codes, headers, caching, and idempotency. Easy to test and load-test | Astro Actions (nice for forms, hides HTTP details) |
| D20 | Payments | **Stripe Poland** (Hosted Checkout redirect, `checkout.stripe.com`, PLN) behind `PaymentProvider` (section 4.1) | `0 PLN/mo` fixed & `0 PLN` setup; BLIK, cards, Apple/Google Pay, and Przelewy24; PCI `SAQ A`; pure `fetch` + Web Crypto HMAC-SHA-256 on Workers | Przelewy24 direct (`1.29% + 0.30 PLN`, `59 PLN` refundable activation, slower onboarding) |
| D21 | Shipping | **InPost Paczkomat 24/7 + Kurier** (manual fulfilment in v1; Geowidget v5 lazy modal on `/kasa`; `XS` Mini / `A` / `B` / `C` gating; free Paczkomat `>= 200 zł`) | Smallest reliable flow for Poland-only drops; label API automation stays post-v1 | Courier only; carrier API automation |
| D22 | Stock reservation | Reserve stock when the buyer **starts checkout**, not at add-to-cart, with a short hold (default 10 minutes) | Idle carts and bots cannot lock stock | Reserve only at payment confirmation (no holds; refund when oversold) |
| D23 | Inventory integrity | Enforced **in the database**: `CHECK` constraints, atomic batches, counters `sold` and `reserved` per variant | A bug in app code still cannot oversell (section 3.4) | Application-level locking (fragile; rejected) |
| D24 | Catalog sync | CI-driven one-way sync from Sanity to D1 for commercial fields, with a "freeze once live" guard | One pipeline, readable diff in CI logs, no public sync endpoint to secure | Sanity webhook to a Worker endpoint to D1 (faster, adds an inbound endpoint) |
| D25 | Environments | Local, staging (private, auto-deployed), production (manual promotion) | A safe place to rehearse a drop | Per-pull-request preview environments (more moving parts) |

**Rejected stacks (and why).** Next.js on Vercel: the Hobby plan is limited to non-commercial use, so a store would need the paid plan `[V14]`. Next.js on Workers: large server bundle under Workers limits `[V14]`. Supabase free plan: projects can pause after inactivity, unacceptable for a store `[V14]`. Self-hosted Payload CMS: needs a Node server and Postgres, which means paid hosting `[V14]`.

### 1.2 Free-tier envelope and tripwires

Cloudflare and Sanity figures verified in M0/M2; remaining service limits stay tagged `[V8, V15]`. The point of the table is to know **which limit breaks first** and what to do.

| Service | Limit that matters | Expected peak for one drop | What happens at the limit | Escape hatch |
| --- | --- | --- | --- | --- |
| Workers (Free) | 100,000 dynamic requests per day; 10 ms CPU per invocation; 50 subrequests; 128 MB RAM; 64 MiB uncompressed script limit (old 3 MB compressed cap removed). Static asset requests are free and unlimited (up to 20k files, 25 MiB/file) | Roughly 5k to 20k dynamic requests with 100 buyers | Dynamic endpoints fail until the 00:00 UTC reset; static pages keep working | Workers Paid (USD 5/month base + usage) |
| D1 (Free) | 5M rows read and 100k rows written per day; 5 GB total storage (max 500 MB/DB, 10 DBs); 50 queries/invocation (`db.batch()` counts as 1 query) | Under 1M reads and 5k writes | Queries fail until 00:00 UTC reset | Paid plan |
| Sanity (Free) | 20 seats, 2 public datasets, 10,000 docs (assets excluded), 250k API req/mo, 1M API CDN req/mo, 100 GB bandwidth & 100 GB storage (hard cap -> HTTP 402, no surprise bill) | Build-time queries plus image traffic | API/CDN returns HTTP 402 until monthly reset; uploads blocked at storage cap | Offload media to R2, or the Growth plan |
| Resend (Free) | About 3,000 emails per month and 100 per day `[V8]` | Order emails under 20 per drop. **Drop alert equals waitlist size** | Sends rejected over the daily cap | Resend Pro, or Brevo |
| Turnstile | Free, no hard cap known `[V9]` | Not applicable | Not applicable | Not applicable |
| Cloudflare Access (Free) | Up to 50 users `[V10]` | 1 or 2 | Not applicable | Not applicable |
| Sentry (Free) | About 5k errors per month `[V15]` | Low | Events dropped | Sampling |
| GitHub Actions | 2,000 free Linux minutes/month on private repositories (Windows 2x, macOS 10x) | About 10 to 15 minutes per CI run | CI stops | Public repository, or pay |
| Domain name | About 50 to 120 PLN per year | Not applicable | Not applicable | Not applicable |

The most likely first tripwire is the **daily email cap** when the waitlist grows past it, followed by the **Workers CPU limit** on busier server routes. Both are measured in M6 to M9.

---

## 2. Frontend architecture

### 2.1 Rendering model

- **Static-first.** Every public page (home, product, archive, about) is generated at build time from Sanity content and served as plain files from the edge. It is like printing a catalog ahead of time: it opens instantly, costs nothing per visit, and keeps working even if the database or the CMS is down.
- **Live parts are islands or small scripts.** Only the photo reel (a small script), the gallery viewer (loaded on first open), drop status and countdown, stock badges, add-to-cart, the cart drawer, the waitlist form, and the checkout form run JavaScript. Of these, only the drop, stock, cart, waitlist, and checkout parts call `/api/v1/*`.
- **Server (on-demand) routes** exist only for `/api/*`, `/admin/*`, `/kasa`, `/zamowienie/*`, and `/lista/*`. Everything else is prerendered.
- **Two-clock rule.** *Content* goes live when the owner publishes (a rebuild takes a few minutes). *Sales* go live when the **server clock** reaches `opens_at`. The owner publishes 30 to 60 minutes before the drop. Pages show "opens at 18:00" with a countdown and a disabled button. At 18:00 the API starts accepting holds. No deploy happens at the moment of opening, so there is no race between a deploy and the drop.
- **Without JavaScript**, all content is readable: the photo reel becomes a plain vertical flow of text and photos. Buying needs JavaScript (cart and bot check). A `<noscript>` note says so.

### 2.2 Routes

| Route | Purpose | Rendering | Indexed |
| --- | --- | --- | --- |
| `/` | The photo reel (landing text, then every product), drop status, waitlist, archive teaser | Static | Yes |
| `/produkty/[slug]` | Product page: the reel for that product, photo grid (`#photos`), details, and buy box | Static | Yes |
| `/archiwum` | Archive of past drops and portfolio projects | Static | Yes |
| `/archiwum/[slug]` | Project or ended-drop piece | Static | Yes |
| `/o-mnie` | About the maker (optional; may start as a section on `/`) | Static | Yes |
| `/kasa` | Checkout: hold timer, contact details, shipping, payment | On-demand | No |
| `/zamowienie/[token]` | Order status for the buyer | On-demand | No |
| `/lista/potwierdz`, `/lista/wypisz` | Waitlist confirm and unsubscribe | On-demand | No |
| Legal pages (terms, privacy, cookies, delivery and returns) | URLs reserved now; content DEFERRED (section 8) | Static | Yes |
| `/admin/*` | Owner operations | On-demand, behind Access | No |
| `/api/v1/*`, `/api/admin/*`, `/api/health` | JSON API | On-demand | No |
| `/dev/*` | Component and state gallery | Non-production builds only | No |

Public URLs are Polish (SEO and clarity). Technical URLs are English.

### 2.3 Directory structure

```
pycshop/
├─ SPEC.md                         this document
├─ AGENTS.md                       short rules for AI assistants; points to SPEC.md
├─ README.md                       commands and setup
├─ .github/
│  ├─ copilot-instructions.md      same rules, Copilot format
│  ├─ dependabot.yml
│  └─ workflows/                   ci, deploy-staging, deploy-production,
│                                  promote-production, nightly-backup
├─ astro.config.mjs
├─ cloudflare.config.ts            Cloudflare bindings & triggers per mode (D1, vars, cron)
├─ drizzle.config.ts
├─ migrations/                     SQL migrations (generated, reviewed, committed)
├─ public/
│  ├─ _headers                     security and cache headers for static files
│  ├─ robots.txt
│  └─ fonts/                       self-hosted WOFF2
├─ studio/                         Sanity Studio: schemas and config
├─ scripts/                        sync-catalog, seed-dev, check-invariants
├─ src/
│  ├─ pages/                       routes (section 2.2) and pages/api/*
│  ├─ layouts/
│  ├─ components/
│  │  ├─ ui/                       Button, Badge, Dialog, Icon, VisuallyHidden
│  │  ├─ sections/                 Hero, DropHeader, Reel, ProductChapter, PhotoGrid,
│  │  │                            ArchiveGrid, WaitlistCta, SiteHeader, SiteFooter
│  │  ├─ media/                    MediaImage, MediaVideo
│  │  └─ islands/                  DropStatus, StockBadge, GalleryViewer, AddToCart,
│  │                               CartButton, CartDrawer, WaitlistForm, CheckoutForm
│  ├─ lib/
│  │  ├─ domain/                   drop-state, money, inventory, orders, order-state
│  │  │                            (no framework imports; fully unit-testable)
│  │  ├─ adapters/                 email/, payments/ (fake now), shipping/,
│  │  │                            turnstile, rate-limit
│  │  ├─ cms/                      Sanity client, typed queries, Zod schemas
│  │  ├─ http/                     handler wrapper, error format, cache, session
│  │  ├─ security/                 access-jwt, hmac, csp
│  │  └─ motion/                   reduced-motion, reveal, reel
│  ├─ db/                          schema.ts, client.ts
│  ├─ i18n/pl.ts                   all UI strings
│  ├─ styles/                      tokens.css, base.css, motion.css
│  ├─ worker/entrypoint.ts         Worker entry wrapping Astro fetch + scheduled()
│  ├─ worker/scheduled.ts          cron dispatcher invoked by entrypoint.ts
│  └─ env.d.ts
└─ tests/                          unit/, integration/, e2e/, fixtures/
```

Rule: only `src/lib/domain/inventory.ts` may change `reserved` or `sold`. Nothing else writes those columns.

### 2.4 Component breakdown

| Component | Kind | Hydration | Responsibility |
| --- | --- | --- | --- |
| `SiteHeader`, `SiteFooter`, `SkipLink` | Static | None | Navigation, landmarks, footer slots (legal links, consent slot) |
| `Hero` | Static | None | The landing chapter: brand intro, drop status block, scroll cue. Its cover photo is the first layer of the reel and the LCP image |
| `DropHeader` | Static | None | Server-rendered drop name, schedule text, and state wording at build time |
| `DropStatus` | Island | `client:idle` | Upgrades `DropHeader` into a live countdown and state (upcoming, live, sold out, closed). Fixed dimensions, so no layout shift |
| `Reel` | Static markup plus a small vanilla script | Starts at idle. No framework. At most 4 KB gzip | The continuous scroll experience: the landing page flows into the product photos, and every photo flows into the next (section 2.12) |
| `ProductChapter` | Static | None | The text steps of one product: story, details, price, buy box, photo captions. Its photos are layers of the reel. Its entrance animation is started by `Reveal` (section 2.5) |
| `PhotoGrid` | Static | None | Thumbnail grid on product pages (`#photos`). Each tile opens the gallery viewer |
| `GalleryViewer` | Island | On demand: loaded the first time it opens. At most 10 KB gzip | The classic gallery: thumbnail grid, large view, swipe, arrows (section 2.12) |
| `VariantSelector` | Island | `client:visible` | Switches active variant on product/chapter views and syncs price, `StockBadge`, `AddToCart`, and linked `Reel`/`GalleryViewer` photo |
| `StockBadge` | Island | `client:visible` | "Last piece", "2 left", "All pieces on hold", "Sold out" |
| `AddToCart` | Island | `client:visible` | Quantity and add button; honors `max_per_order` |
| `CartButton` | Island | `client:idle` | Header cart icon and count |
| `CartDrawer` | Island | `client:idle`, heavy part lazy-loaded on first open | Slide-over cart in a native `<dialog>` |
| `CheckoutForm` | Island | `client:load` on `/kasa` only | Contact details, shipping choice, hold timer, payment step |
| `WaitlistForm` | Island | `client:visible` | Email signup with bot check and uniform responses |
| `MediaImage`, `MediaVideo` | Static | Tiny inline script for video play/pause | Responsive images and lazy video (section 2.7) |
| `ArchiveGrid` | Static | None | Past drops and projects |
| `Seo` | Static | None | Meta tags, Open Graph, JSON-LD |
| `Reveal` | Static helper | One shared observer script | Marks elements with `data-reveal`. Plays their one-time entrance animation when they scroll into view |

Shared client modules: `cart-store` (zero-dependency pub-sub store with `localStorage` under `cart:v1`, matching `live-drop-store.ts` to avoid extra dependencies per section 6.7 rule 7), `server-clock` (offset between server and browser time), `reduced-motion`, `reveal`, `reel`.

### 2.5 Scrollytelling and animation strategy

**Intent: minimal, not dull.** The design is clean and quiet, but it is not static. Motion is concentrated in one place, **the photo reel**: the landing page flows smoothly into the product photos, every photo flows smoothly into the next, and each new product enters gently. The gallery viewer also switches photos smoothly. Everything else stays almost still. We add no sparkle, and we use no effect that loads the phone's processor or graphics chip.

**Narrative.** The landing page flows into the photos of the first product, then through every photo of every product, then into the waitlist and archive. Section 2.12 has the full behavior.

**Layouts**

- **Landing chapter (hero).** Brand statement, drop status block, and a scroll cue, next to the reel's frame, which shows the cover photo. The cover photo is the LCP image and is never animated on load. The scroll cue does not loop.
- **The reel, large screens.** Two columns: text on one side, a sticky photo frame on the other.
- **The reel, phones.** The frame is sticky at the top (capped at `min(42svh, 300px)`, falling back to plain vertical flow on short viewports or high zoom) and the text steps scroll beneath it.
- **No JavaScript, or reduced motion.** A plain vertical flow of text and photos, with no sticky frame and no fades.
- **Page changes.** Normal navigation, no page transition in v1. A plain crossfade through cross-document View Transitions (Chromium + Safari 18.2+; progressive enhancement) may be evaluated in M4, and is kept only if it passes the motion budget below.

**What moves (the complete list)**

| Moment | Effect | Duration | How |
| --- | --- | --- | --- |
| Landing page into the first product, and every later product | The hero text scrolls away as usual while the frame crossfades from the cover photo to the first photo of the product. The incoming photo settles in with a very slight scale from 1.03 to 1. The title, short text, price, and buy box rise a few pixels and fade in one after another (at most 4 items, 80 ms apart). Plays once per product and never reverses on scroll up | 600 to 700 ms | Layer `opacity` and `transform` transitions, started by one shared IntersectionObserver |
| Photo to photo inside a product | Plain crossfade. The frame never changes size, so nothing jumps | 300 to 350 ms | Stacked layers with an opacity transition. The scroll position starts the fade but does not drive it, so there is never a half-faded photo |
| Gallery viewer opens, photos switch | The overlay fades in. Photos move by native swipe or smooth scroll | 150 to 200 ms for the overlay | Native `<dialog>` and a native scroll-snap strip. No auto-advancing slideshow |
| Cart opens and closes | Drawer slides in, backdrop fades | 250 ms | `transform` and `opacity` |
| Small confirmations | Button press (scale 0.98), cart count bump on add, stock badge color change | 120 to 200 ms | CSS transitions, no size changes |

Anything not in this table does not move. A new effect needs an explicit change to this file first.

**Photo reel and gallery viewer.** Behavior, loading rules, and accessibility of both are specified in section 2.12. The rules there (one fixed frame shape, at most 3 loaded layers, fade only after decode, plain flow under reduced motion) are part of this motion budget.

**Not allowed (decided)**

Sparkles, glitter, particles, confetti, glow or neon effects; animated gradients or backgrounds; cursor effects or custom cursors; 3D tilt; WebGL, canvas, or Three.js backgrounds; parallax layers; scroll-linked (scrubbed) effects, where animation progress follows the scroll position; looping decorative animations; auto-advancing carousels; autoplaying full-screen background video; decorative loading screens and splash animations; text effects such as typewriter or scramble; animated `filter: blur()`, `backdrop-filter`, or box-shadow; and any scroll hijacking.

**Motion budget (protects weak phones and batteries)**

- **At rest, the page does nothing.** With no scrolling and no interaction, no animation runs. The only visual updates are the countdown text (once per second, only while visible) and a video that is in view and playing.
- Animate only `transform` and `opacity`. Never width, height, top, left, margins, or shadows.
- At most about 6 elements animate at the same time, and at most 3 large composited layers exist at once. `will-change` is set only while an animation runs.
- Entrances are one-shot. Durations stay between 120 and 700 ms. One easing family. Tokens `--dur-*` and `--ease-*` are shared everywhere.
- **No scroll hijacking.** No smooth-scroll libraries and no mandatory page-level scroll snapping. Native scrolling keeps iOS momentum, find-in-page, anchors, and accessibility intact.
- No scroll event listeners for animation. One shared IntersectionObserver does the triggering.
- **Never hide or animate the LCP element** or other above-the-fold content on load. Anything already visible on first paint is shown immediately, with no entrance animation.
- At most one video plays at a time, and the hero never contains a video.
- The initial hidden state of entrances is applied only when JavaScript runs (`html.js` class), and a `<noscript>` rule shows everything. A failsafe also reveals everything if the entrance script has not initialized within 3 seconds of page load, so content is never invisible by accident.
- Verification: idle CPU is close to 0 percent in the DevTools performance monitor, and the frame-rate check below passes in the lab and on a real phone.

**Reduced motion** (`prefers-reduced-motion: reduce`). The reel becomes a plain vertical flow of text and photos, with no sticky frame and no fades. Other entrances show instantly or fade in 150 ms or less. In the gallery viewer, photos change without animation. The cart drawer does not slide. Videos do not autoplay (poster plus play button). `scroll-behavior` is `auto`. `Save-Data` and reduced-data signals (`navigator.connection?.saveData`, Chromium progressive enhancement) also disable autoplay video. Swiping a photo strip on a touch screen is the user's own scroll and stays available. All JavaScript animation goes through `src/lib/motion/`, which reads `matchMedia` once and listens for changes.

**Frame-rate target.** 60 FPS on a mid-range phone: no frame longer than 16.7 ms in a normal scroll and no long task over 50 ms during scroll. Checked in M3 and M17 with DevTools at 4x CPU throttling and on a real mid-range Android phone.

### 2.6 Core Web Vitals, zero layout shift, and budgets

| Metric | Lab target (throttled mobile) | Field "good" threshold |
| --- | --- | --- |
| LCP | 2.0 s or less | 2.5 s |
| CLS | 0.02 or less | 0.1 |
| INP | 150 ms or less | 200 ms |
| TTFB | 200 ms or less from the edge | Not applicable |
| JavaScript on home (gzip) | 70 KB or less | Not applicable |
| CSS on home (gzip) | 25 KB or less | Not applicable |
| Fonts | 60 KB or less, at most 2 files | Not applicable |
| Hero image on mobile | 150 KB or less | Not applicable |
| Initial transfer before lazy media | 500 KB or less | Not applicable |
| Lighthouse mobile | Performance 90 or more, Accessibility 100, SEO 100, Best Practices 95 or more | Not applicable |

**Tactics for zero layout shift**

- Every image and video has intrinsic `width` and `height` (from CMS metadata) or CSS `aspect-ratio`. Space is reserved before load.
- Placeholder: the dominant color, or the tiny LQIP image from CMS metadata scaled up by the browser (no CSS `filter: blur()`, which is costly on weak phones). There is no flash of an empty box.
- Islands render their text on the server and keep identical dimensions after hydration. Counters use `font-variant-numeric: tabular-nums` and a fixed minimum width. Badges have a fixed height.
- Fonts: self-hosted variable WOFF2, preloaded, `font-display: swap`, with a fallback adjusted by `size-adjust` and `ascent-override`. The subset **must include Latin Extended-A** (Polish letters: ą ć ę ł ń ó ś ź ż), otherwise those glyphs fall back to another font and shift text.
- The cart drawer is a fixed overlay, so opening it never moves page content. Use `scrollbar-gutter: stable`.
- Use `svh` or `dvh` instead of `vh` for full-height sections, so mobile browser toolbars do not cause jumps.
- Notices appear in reserved space or as overlays. Nothing is inserted above existing content after load.

**Loading strategy**

- Hero LCP image: `fetchpriority="high"`, preloaded with `imagesrcset`, never lazy.
- Below the fold: `loading="lazy"`, `decoding="async"`. Use `content-visibility: auto` with `contain-intrinsic-size` on long sections, and check that anchor links still land correctly.
- Islands hydrate on `client:visible` or `client:idle`. The Turnstile script loads only when a protected form receives focus or checkout starts.
- Caching: hashed assets use `Cache-Control: public, max-age=31536000, immutable`. HTML is always revalidated so a deploy appears immediately (applied via `public/_headers` in Workers Static Assets).
- Measurement: Lighthouse CI on pull requests (warn first, block from M17) and Cloudflare Web Analytics for real-user LCP, CLS, and INP.

### 2.7 Media

**Photos**

- The owner uploads originals to Sanity: sRGB JPEG, PNG, or WebP, long edge 3000 to 4000 px. The CMS rejects images under 2000 px. Hotspot and crop are set in the Studio.
- The site never links originals. It builds responsive URLs from the Sanity image CDN via `@sanity/image-url` (`auto=format`, `q=75`, widths `320` to `2000`, `srcset` and `sizes`, passing the full image object for `crop` and `hotspot`). Note that first requests for AVIF may temporarily return WebP/JPEG while AVIF encodes asynchronously.
- Alt text is required for every image in the CMS. Decorative images are flagged explicitly.
- `MediaImage` renders `<img>` with `srcset`, `sizes`, `width`, `height`, `alt`, a placeholder, and `loading` and `fetchpriority` chosen by position on the page.

**Short videos**

- Silent loops of 8 seconds or less, no audio track. MP4 (H.264) in a 720p version for mobile and a 1080p version for desktop. Target 1.5 MB, hard cap 3 MB. WebM or AV1 may be added later.
- Markup: `muted playsinline loop preload="none"` with a `poster` (first frame as AVIF or WebP). An IntersectionObserver starts playback when at least 50 percent visible and pauses it when off-screen, which saves CPU and battery.
- Any autoplaying video longer than 5 seconds has a visible pause and play button (WCAG 2.2.2). No autoplay under reduced motion or `Save-Data`.
- At most one video plays at a time, and the hero never contains a video.
- Decorative videos are `aria-hidden`. Informative videos get a nearby text alternative.
- Hosting: Sanity file assets (`sanity.fileAsset`, supports HTTP `Range` requests) in v1. Move to R2 behind the custom domain if Sanity bandwidth becomes a limit `[V19]`.

Not in v1: interactive 3D viewer (owner decision), Cloudflare Stream, proxying images through our own domain.

### 2.8 Mobile-first and responsive design

- Design at 360 px first. Enhance at 768, 1024, and 1280 px. Single column by default.
- Fluid type and spacing with `clamp()`, defined as tokens in `tokens.css`.
- Touch targets at least 44 by 44 px. On phones the product page has a sticky bottom bar with the primary action. It never covers content or focused elements.
- Hover effects are enhancements only (`@media (hover: hover)`).
- Safe-area insets for notched phones. No horizontal scroll at any width.
- The photo reel works on phones too: a sticky frame at the top (capped at `min(42svh, 300px)`, falling back to plain vertical flow on short viewports or high zoom) with the text beneath it. To keep it light, the frame has one fixed shape, only opacity and a small scale change are animated, and at most 3 photo layers hold an image at a time. Reduced-motion and no-JS visitors get the plain vertical flow (section 2.12).
- Browser support: evergreen browsers (latest two major versions of Chrome, Edge, Firefox, and Safari including iOS). Widely available Baseline features (including `@starting-style`) by default. Newer features (cross-document View Transitions, `Save-Data`) only as progressive enhancement behind `@supports` or feature checks.

### 2.9 SEO fundamentals

- Static HTML with a unique `<title>` and meta description per page, `lang="pl"`, canonical URLs, one `<h1>` per page, and semantic landmarks.
- Open Graph and Twitter cards. The image comes from the CMS, cropped to 1200 by 630 through the image CDN using the hotspot.
- JSON-LD: `Organization`, `WebSite`, `BreadcrumbList`, and `Product` with `Offer` on product pages. Availability reflects the state at the last build. The site is rebuilt when a drop closes.
- `sitemap.xml` (Astro sitemap integration) lists public pages only. `robots.txt` blocks admin, API, checkout, and order pages. Staging is `noindex` and also protected by Access.
- Ended-drop pieces stay indexable in the archive with an "ended" label. They are long-term portfolio value.
- Performance and accessibility are search ranking inputs, so the budgets in section 2.6 apply.

### 2.10 Accessibility (WCAG 2.1 AA)

- Semantic HTML first: landmarks, ordered headings, buttons for actions, links for navigation.
- Skip link. Visible focus ring with at least 3:1 contrast. Logical tab order. No keyboard traps.
- Contrast: text at least 4.5:1 (large text 3:1), UI components and focus indicators at least 3:1. A script checks every token pair, and axe checks rendered pages.
- **Cart drawer** uses a native `<dialog>` opened with `showModal()`: focus trap, Esc closes, background is inert, focus returns to the opener. It has an accessible name. A polite live region announces add, remove, and errors.
- Forms: visible labels (no placeholder-as-label), correct `autocomplete`, `type`, and `inputmode`, inline errors linked with `aria-describedby`, and an error summary that receives focus.
- Status messages: stock changes are announced only for the focused product, not globally. The hold timer is announced at 5 minutes, 1 minute, and expiry.
- Countdown: the visual digits are `aria-hidden`. A visually hidden full sentence (for example "Drop opens 20 December at 18:00") is the accessible text.
- Motion: reduced-motion support (section 2.5), accessible reel and gallery viewer (section 2.12), no flashing, and a pause control for long autoplay video.
- Images have meaningful alt text from the CMS. Decorative images use `alt=""`.
- Usable at 200 percent zoom and at 320 px width. Text spacing overrides do not break the layout.
- Testing: axe-core in Playwright for every template (blocking), a manual keyboard pass every milestone, and a screen-reader pass (NVDA and VoiceOver) in M17.
- Conformance target is WCAG 2.1 AA. Review of legal accessibility obligations is DEFERRED (section 8).

### 2.11 Client data flow: cart and drop state

- The cart is a list of `{variantId, qty}` in localStorage through a small store, under a versioned key (`cart:v1`). It is validated on load and unknown variants are dropped. It is user-editable data, so the server never trusts it.
- Display data (title, image, display price) comes from a static, build-time `catalog.json`, so the drawer needs no API call. It is for display only.
- The browser measures the offset `serverNow - Date.now()` from `GET /api/v1/drop` and uses it for countdowns and the hold timer.
- Stock refresh: once on load. While a drop is live and the tab is visible, at most once per 15 seconds with about 20 percent jitter. Polling stops when everything is sold out. One refresh on `visibilitychange`.
- Flow: add to cart (no server call, no hold), open drawer, "Checkout" calls `POST /api/v1/reservations`, `/kasa` shows the hold timer, payment (DEFERRED), order page.
- Designed error states: sold out in the meantime, hold expired, price changed, network failure, rate limited, drop closed.

### 2.12 Photo reel and gallery viewer

The site presents product photography in two complementary ways:

- **The photo reel (`Reel`)** on `/` and `/produkty/[slug]`: a continuous, scroll-driven reading flow with one sticky media frame.
- **The photo grid (`PhotoGrid`) and gallery viewer (`GalleryViewer`)** on `/produkty/[slug]` (`#photos`): a static thumbnail grid and an on-demand full-screen viewer for inspecting individual photos directly.

Both follow the motion budget in section 2.5 and the media budgets in section 2.7.

#### Photo reel (`Reel`)

**Progressive enhancement (one DOM, two modes)**

- The static HTML renders a plain vertical flow of chapters (`Hero`, then each `ProductChapter`) with semantic `<figure>` elements, images, captions, and alt text in natural reading order.
- Only when JavaScript runs **and** `prefers-reduced-motion: no-preference` **and** the viewport height is at least `600px` does `src/lib/motion/reel.ts` activate the sticky stage mode.
- Without JavaScript, under `prefers-reduced-motion: reduce`, or on very short viewports (landscape phones, 200 percent browser zoom), the page stays in the plain vertical flow with no sticky frame and no fades.

**Layout and fixed frame geometry**

- **One fixed frame shape.** The sticky stage uses a single aspect ratio token (`--reel-aspect`, e.g. `4 / 5`) across every photo in the reel. Portrait and landscape originals are cropped through the Sanity hotspot so the frame never changes height and CLS stays `0`.
- **Large screens (`>= 1024px`).** Two columns: scrolling text steps (`ProductChapter`) on one side, sticky media frame on the other.
- **Phones (`< 1024px`).** Sticky media frame pinned at the top, capped at `min(42svh, 300px)` so the header, sticky frame, and mobile sticky action bar still leave comfortable reading space. `scroll-padding-top` and `scroll-padding-bottom` match the sticky chrome so anchors and focused controls are never covered.
- Clicking or tapping the sticky frame opens `GalleryViewer` at the currently displayed photo (on product pages) or links to that product (on `/`).

**Scroll triggering and transitions**

- Driven by one shared `IntersectionObserver` watching step markers (`data-reel-step`) inside a centered viewport band (for example `rootMargin: "-40% 0px -40% 0px"`). No `scroll` event listeners.
- **Discrete transitions, never scrubbed.** Entering a step starts a CSS transition; scroll position never controls intermediate progress, so a photo is never left half-faded.
  - Inside a product: `300 to 350 ms` opacity crossfade.
  - Across a product boundary (including Hero into the first product): `600 to 700 ms` opacity crossfade with incoming `scale(1.03)` to `scale(1)`.
- **Fast-scroll coalescing.** If the visitor scrolls quickly past multiple steps, intermediate transitions are skipped and only the latest active step transitions in.
- **LCP rule.** The first layer (Hero cover photo on `/`, lead photo on `/produkty/[slug]`) is rendered in static HTML with `fetchpriority="high"`, visible on first paint, and never animated on load.
- **Variant sync.** Selecting a variant in the buy box switches the reel frame to that variant's linked photo (when configured in Sanity) without jumping scroll position.

**Layer budget and decode-before-fade**

- The sticky stage holds **at most 3 populated media layers** at once: `previous` (fading out), `current` (visible), and `next` (preloaded one step ahead in the current scroll direction). Earlier layers are cleared to bound GPU memory on low-RAM phones.
- **Fade only after decode.** Before promoting an incoming photo to `current`, wait for `img.decode()` (with a short timeout fallback so a stalled network shows the LQIP/dominant-color placeholder rather than freezing). A blank or half-decoded frame must never flash during a crossfade.
- **Short videos in the reel** follow section 2.7: poster shown first, play only while the step is active and at least 50 percent visible, pause immediately on exit, at most one playing at a time, never in the hero, and no autoplay under `prefers-reduced-motion: reduce` or `Save-Data`.
- **Bundle and GPU budget.** `src/lib/motion/reel.ts` is vanilla TypeScript, initialized at idle, **at most 4 KB gzip**. `will-change: opacity, transform` is set only while a transition is running and cleared on `transitionend`.

#### Photo grid (`PhotoGrid`) and gallery viewer (`GalleryViewer`)

**Static entry point (`PhotoGrid`)**

- Rendered statically on `/produkty/[slug]` at `#photos`. Displays all product photos as a responsive thumbnail grid with explicit dimensions, lazy loading, and descriptive button labels (for example `"Otwórz zdjęcie 3 z 8"`).
- Works without JavaScript by linking each tile directly to its full responsive image (or keeping the inline `<figure>` visible in the plain vertical flow).

**On-demand viewer (`GalleryViewer`)**

- **Lazy loaded.** Zero JavaScript on initial page load. Dynamically imported on first open; **at most 10 KB gzip**. Opening causes zero layout shift.
- **Dialog mechanics.** Uses a native `<dialog>` opened with `showModal()`, providing top-layer stacking, inert background, `Esc` and backdrop click to close, and automatic focus restoration to the opener. Overlay fades in/out in `150 to 200 ms`.
- **Navigation and touch.**
  - Main strip uses native CSS `scroll-snap-type: x mandatory` (`scroll-snap-align: center`) so touch swipe and trackpad scrolling stay native—no JS drag hijacking and no blocked pinch-zoom.
  - Controls: Previous / Next buttons, Close button (all at least `44 by 44 px`), photo counter (`tabular-nums`, e.g. `3 / 8`), caption area, and a synced thumbnail bar.
  - Keyboard: `ArrowLeft` / `ArrowRight` step one photo, `Home` / `End` jump to first/last, `Esc` closes.
  - No auto-advancing slideshow.
- **Image loading.** Loads the current photo and its immediate neighbors (`index - 1`, `index`, `index + 1`) using responsive `srcset` URLs from the Sanity CDN—never all originals at once.
- **Reduced motion.** Under `prefers-reduced-motion: reduce`, the overlay appears without fade and Previous/Next/thumbnail jumps use instant scrolling (`behavior: "instant"`). Native touch swiping remains available.

#### Accessibility rules (both components)

- **No duplicate screen-reader announcements.** When the sticky reel stage is active, its visual layer container is `aria-hidden="true"` so screen readers read the single semantic `<figure>` and `alt` text in the chapter flow without hearing every photo twice.
- **Focus safety.** Sticky frames never trap keyboard focus and never obscure focused links, buttons, or variant selectors.
- **Viewer announcements.** `<dialog>` carries an accessible name (product title). Changing photos updates a polite live region (`aria-live="polite"`) with the index and caption/alt text (for example `"Zdjęcie 3 z 8: detal faktury"`).
- **Video pause control.** Any autoplaying reel video longer than 5 seconds includes a keyboard-reachable pause/play button (WCAG 2.2.2).

---

## 3. Backend and database architecture

### 3.1 Who owns which data

| Data | Lives in | Written by | Why |
| --- | --- | --- | --- |
| Titles, stories, photos, videos, alt text, SEO fields | Sanity | Owner in the Studio | Rich editor. Baked into pages at build time |
| Drop schedule (opens, closes, announce time) | Sanity, synced to D1 | Owner | The server must enforce it |
| Variant SKU, label, price, edition size, max per order, parcel size, weight | Sanity, synced to D1 (sync-owned columns) | Owner | One place to edit. The server needs an authoritative copy |
| Stock counters (`sold`, `reserved`), holds, orders, order status | D1 only | Server code | Transactional integrity |
| Stock corrections, sales kill switch, close early | D1 only | Owner through `/admin` | Immediate effect, no rebuild |
| Waitlist, email outbox | D1 only | Server code | We own the data. It stays portable |
| Audit log | D1 only | Server code | Accountability |

**The live shop never calls Sanity at runtime.** If Sanity is down, shoppers do not notice.

### 3.2 Data model (initial)

Column ownership is part of the design: the catalog sync writes only the sync-owned columns, the server runtime writes counters and states, and the admin writes only its own fields. This prevents the sync from overwriting live stock.

| Entity | Key columns | Notes |
| --- | --- | --- |
| `drops` | `id` (Sanity id), `slug`, `title`, `opens_at`, `closes_at`, `announce_at`, `max_items_per_order`, `hold_minutes` (default 10), `catalog_version`, `synced_at`. Admin-owned: `sales_enabled` (default 1), `closed_early_at`. Runtime-owned: `announced_at` | Times are UTC epoch milliseconds. At most one drop may be upcoming or live at a time |
| `products` | `id` (Sanity id), `drop_id`, `slug`, `title`, `position` | Minimal copy. Rich content stays in Sanity |
| `variants` | `id` (immutable Sanity surrogate `productId:variantKey`), `sku` (unique display code), `product_id`, `label`, `price_minor`, `edition_size`, `stock_adjustment`, `sold`, `reserved`, `max_per_order`, `parcel_size`, `weight_g`, `is_active` | Excerpt below. The core of inventory |
| `reservations` | `id` (ULID), `session_hash`, `ip_hash`, `idempotency_key`, `status`, `created_at`, `expires_at`, `extended_at` | A "hold" on stock during checkout |
| `reservation_items` | `reservation_id`, `variant_id`, `qty`, `unit_price_minor` | Price snapshot taken at hold time |
| `orders` | `id` (ULID), `public_number`, `status`, `reservation_id` (unique FK to `reservations.id`), `email`, `full_name`, `phone`, `shipping_method`, `shipping_data` (JSON: locker code or address), `billing_data` (optional JSON: JDG VAT/NIP), `subtotal_minor`, `shipping_minor`, `total_minor`, `currency`, `access_token_hash`, `tracking_number`, timestamps (`created_at`, `paid_at`, `shipped_at`, `cancelled_at`), `notes`, `consent_version` (accepted legal terms/privacy version, M14 / Gate G3) | `public_number` comes from the `counters` table, incremented inside the order batch |
| `order_items` | `order_id`, `variant_id`, `sku`, `title_snapshot`, `label_snapshot`, `unit_price_minor`, `qty` | Snapshots keep old orders correct if the catalog changes |
| `payments` | `id`, `order_id`, `provider`, `provider_ref` (unique), `status`, `amount_minor`, `currency`, timestamps | **DEFERRED placeholder.** Final shape set in the payments step |
| `payment_events` | `provider`, `event_id` (primary key together), `type`, `received_at`, `processed_at`, `outcome` | **DEFERRED placeholder.** Idempotency record for webhooks |
| `waitlist_subscribers` | `id`, `email_normalized` (unique), `status` (pending, confirmed, unsubscribed), `confirm_token_hash`, `confirm_token_expires_at`, `unsubscribe_token_hash`, `created_at`, `confirmed_at`, `unsubscribed_at`, `consent_version`, `source` | Exact consent-evidence columns are set in the legal step; `unsubscribe_token_hash` accompanies stateless HMAC-SHA-256 verification so cron drop-alerts generate unforgeable links without storing plaintext tokens |
| `email_outbox` | `id`, `kind`, `to_email`, `payload` (JSON), `status`, `attempts`, `next_attempt_at`, `dedupe_key` (unique), `created_at`, `sent_at`, `error` | Durable email queue (section 4.3) |
| `audit_log` | `id`, `at`, `actor`, `action`, `entity_type`, `entity_id`, `before` (JSON), `after` (JSON) | Every admin and system state change |
| `counters` | `name`, `value` | Sequential order numbers |

Excerpt of the critical table (illustrative, not final code):

```sql
CREATE TABLE variants (
  id               TEXT PRIMARY KEY,                               -- immutable surrogate: productId:variantKey
  sku              TEXT NOT NULL UNIQUE,                           -- display code, e.g. D01-MIKOLAJ-STD-MAG
  product_id       TEXT NOT NULL REFERENCES products(id),
  label            TEXT NOT NULL,                                  -- "Standard 122x122 mm / Magnes"
  price_minor      INTEGER NOT NULL CHECK (price_minor > 0),       -- grosz, final price
  edition_size     INTEGER NOT NULL CHECK (edition_size >= 0),     -- owned by catalog sync
  stock_adjustment INTEGER NOT NULL DEFAULT 0,                     -- owned by admin
  sold             INTEGER NOT NULL DEFAULT 0 CHECK (sold >= 0),   -- owned by runtime
  reserved         INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0), -- owned by runtime
  max_per_order    INTEGER NOT NULL DEFAULT 1 CHECK (max_per_order >= 1),
  parcel_size      TEXT NOT NULL DEFAULT 'A' CHECK (parcel_size IN ('A','B','C')), -- [V20]
  weight_g         INTEGER CHECK (weight_g IS NULL OR weight_g > 0),
  is_active        INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  CHECK (edition_size + stock_adjustment >= 0),
  CHECK (sold + reserved <= edition_size + stock_adjustment)       -- the oversell guard
);
-- available = edition_size + stock_adjustment - sold - reserved

CREATE TABLE reservations (
  id              TEXT PRIMARY KEY,                                -- ULID
  session_hash    TEXT NOT NULL,                                   -- HMAC of the session cookie
  ip_hash         TEXT,                                            -- daily-salted HMAC for abuse analysis
  idempotency_key TEXT,
  status          TEXT NOT NULL CHECK (status IN ('active','converted','released','expired')),
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  extended_at     INTEGER,                                         -- set once when hold is extended
  UNIQUE (session_hash, idempotency_key)
);
CREATE INDEX reservations_due ON reservations (status, expires_at);
CREATE INDEX reservations_session ON reservations (session_hash, status);
CREATE INDEX reservations_ip ON reservations (ip_hash, created_at);
```

### 3.3 Conventions

- **Money** is an integer in grosz (`*_minor`), never a float. Currency is `PLN`. Formatting happens only in the UI with `Intl.NumberFormat('pl-PL')`.
- **Time** is UTC epoch milliseconds. Display uses `Europe/Warsaw` through `Intl`. Only the server compares times to decide anything.
- **IDs**: ULID for reservations and orders (sortable). Immutable surrogate `productId:variantKey` for `variants.id`, with `sku` as a unique display code. Sanity document ids for drops and products.
- **Secret tokens** (order link, waitlist confirm and unsubscribe) are 128-bit random, base64url. Only a SHA-256 hash is stored.
- **Identifiers about visitors** (session cookie value, IP) are stored only as HMAC hashes. IP hashes use a daily-rotating salt and exist only for rate limiting and abuse analysis.
- **Text** from users is trimmed and length-limited. Emails are lowercased.
- **Migrations** are additive (expand, then contract). A destructive change takes two releases.

### 3.4 Inventory reservation (the critical mechanism)

**The problem in plain words.** A *race condition*: two buyers click "buy" on the last piece at the same moment. If the code reads "1 left" and then writes "0 left", both can read "1" before either writes, and both buy the same piece. This is called overselling.

**The solution.** Never decide in application code. Let the database decide in one indivisible step, and make the database **refuse impossible states**.

**Definitions.** `available = edition_size + stock_adjustment - sold - reserved`. A *hold* is a `reservations` row with `status = 'active'`.

**Invariants** (always true):

| ID | Statement | Enforced by |
| --- | --- | --- |
| I1 | `sold >= 0` and `reserved >= 0` | `CHECK` |
| I2 | `sold + reserved <= edition_size + stock_adjustment` | `CHECK`. No statement can violate it |
| I3 | `reserved` equals the sum of quantities in active holds of that variant | Nightly `check-invariants`, tests |
| I4 | `sold` equals the sum of quantities in `paid`, `packed`, `shipped`, and `delivered` orders of that variant (excluding `refund_required`) | Nightly `check-invariants`, tests |
| I5 | A hold only moves forward: `active` to `converted`, `released`, or `expired`. Each move is guarded with `WHERE status = 'active'`, so repeating it changes nothing | SQL guards, tests |
| I6 | An order uses the price snapshot taken when the hold was created | `reservation_items.unit_price_minor` |

**Why this cannot oversell.** D1 processes writes one at a time per database. Each statement is atomic. `db.batch()` runs several statements as one transaction with rollback if any fails, and counts as 1 query against the 50-query-per-invocation limit. The `CHECK` in I2 makes any statement that would exceed stock fail. D1 does not offer interactive `BEGIN/COMMIT` from Workers, so the design relies on batches and constraints instead of read-then-write logic.

**Reserve (the hot path)**

1. Validate input (Zod): at most 5 line items, each quantity within `max_per_order`, total within the drop's `max_items_per_order`, no duplicate variants.
2. Apply rate limits (non-D1 Workers Rate Limiting binding / isolate fallback; zero D1 write rows). Verify the Turnstile token before creating a hold.
3. Check `(session_hash, idempotency_key)` + `payload_hash` **before** Step 5b (avoiding `UNIQUE` vs `CHECK` collisions on retries or double-clicks). Identical payload replays the existing hold; mismatched payload returns `409`.
4. Load the drop and variants. Compute the drop state from the **server clock**. Refuse unless the state is `live` and every variant is active and belongs to the active drop.
5. If the client sent `expectedTotalMinor` and it differs from the server total, answer `PRICE_CHANGED` with the new numbers.
6. Run **one batch**:
   a. release expired holds (idempotent);
   b. release this session's current active hold, if any (one hold per session);
   c. insert the new reservation (with `payload_hash` and `ip_hash`);
   d. for each line item, insert a reservation item with the price snapshot and run `UPDATE variants SET reserved = reserved + :qty WHERE id = :id AND is_active = 1 AND product_id IN (SELECT id FROM products WHERE drop_id = :dropId)`.
7. If the batch fails on the `CHECK`, nothing was held. Re-read availability and answer `409 INSUFFICIENT_STOCK` with current numbers.
8. After success, check that each statement changed exactly one row (`meta.changes`). If not (a rare race with a catalog deactivation), release the new hold and answer 409.
9. Respond with the reservation id, `expiresAt`, server-computed items and totals, and `serverNow`.

Illustrative SQL for release and expiry (pattern, not final code). The decrement runs **before** the status flip, inside the same batch:

```sql
UPDATE variants
SET reserved = reserved - (
  SELECT COALESCE(SUM(ri.qty), 0)
  FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
  WHERE ri.variant_id = variants.id AND r.status = 'active' AND r.expires_at <= :now)
WHERE id IN (
  SELECT ri.variant_id
  FROM reservation_items ri JOIN reservations r ON r.id = ri.reservation_id
  WHERE r.status = 'active' AND r.expires_at <= :now);

UPDATE reservations SET status = 'expired'
WHERE status = 'active' AND expires_at <= :now;
```

A repeated run finds no active expired hold, so it changes nothing.

**Convert** (payment succeeded; the trigger is DEFERRED). One batch: `sold += qty`, `reserved -= qty`, hold becomes `converted`, order becomes `paid`. Guarded by the hold still being `active`.

**Late payment** (the hold already expired or was released). Try to re-acquire by `sold += qty`, protected by the `CHECK`. If that fails, the stock went to someone else. The order becomes `refund_required` and the owner is alerted. A paid order must never exist without its stock accounted for.

**Stock correction** (admin). Changes `stock_adjustment` by a signed number with a mandatory reason. The `CHECK` rejects a correction below `sold + reserved`. Audit-logged.

**Cancel after sale** (admin). The owner chooses to restock (`sold -= qty`) or not (for example a damaged piece: `sold -= qty; stock_adjustment -= qty`, keeping `available` unchanged and preserving I2/I4). Audit-logged.

**Hold expiry / release coupling.** Expiring an active hold transitions linked `pending_payment` orders to `expired` inside the same atomic batch; releasing an active hold transitions linked `pending_payment` orders to `cancelled`.

**Decisions on edge cases**

- A hold created before `closes_at` stays valid until its own `expires_at`, so a person mid-payment is not cut off. New holds are refused after closing.
- Several tabs or devices in one session produce one hold. A new hold replaces the old one.
- A double click or network retry with the same `Idempotency-Key` returns the same hold.
- Multi-item carts are all-or-nothing, because they run in one batch.
- Hold length: default 10 minutes, extendable once when payment starts. Final numbers are aligned with the payment provider (DEFERRED).
- Display state `held`: when `available = 0` but `reserved > 0`, the UI says "All remaining pieces are in other carts. Check again in a few minutes." Only when both are zero does it say "Sold out".
- If D1 is unavailable, reserve answers `503` with a friendly message. Nothing partial is left.
- Keep D1 read replication off for the stock-critical path.

**Required tests** (written in M7, run in CI forever):

1. 100 parallel reserve calls for a variant with one piece produce exactly one success and 99 `INSUFFICIENT_STOCK`.
2. A cart where the second item is sold out holds nothing.
3. Expired holds are released by the sweeper and by the next reserve call. Repeating release changes nothing.
4. The same `Idempotency-Key` returns the same hold.
5. Randomized operation sequences (property-based) never violate I1 to I6.
6. Price drift returns `PRICE_CHANGED`.
7. A correction below `sold + reserved` is rejected.
8. Branch coverage of `src/lib/domain/inventory.ts` is at least 90 percent.

### 3.5 State machines

**Drop state** is derived on every request by a pure function `getDropState(drop, now, availability)`. It is never stored.

| State | Condition | Site behavior |
| --- | --- | --- |
| `none` | No current or upcoming drop | Portfolio mode with a waitlist call to action |
| `upcoming` | `now < opens_at` | Countdown. Published products are visible. Buy buttons disabled |
| `live` | `opens_at <= now < closes_at` (or no close time), sales enabled, stock remains | Buying enabled |
| `paused` | In the window but `sales_enabled = 0` | "Sales paused for a moment" notice. Buy buttons disabled |
| `sold_out` | In the window, all pieces sold (or only held) | "Sold out" or "held" message plus waitlist call to action |
| `closed` | `now >= closes_at`, or closed early | Products move to the archive on the next build |

At most one drop may be upcoming or live at a time. The catalog sync rejects overlapping windows. The "current drop" is the one whose window contains now. Otherwise it is the nearest upcoming one. Otherwise it is the most recent closed one.

**Hold:** `active` to `converted`, `released`, or `expired`.

**Order**

| From | To | Trigger |
| --- | --- | --- |
| (new) | `pending_payment` | Order created from an active hold |
| `pending_payment` | `paid` | Payment succeeded (`FakePaymentProvider` in M11; real provider in M12) |
| `pending_payment` | `expired` | Hold expired without payment |
| `pending_payment` | `cancelled` | Buyer releases hold or owner cancels |
| `expired` | `paid` | Late payment succeeded and stock re-acquired |
| `expired`, `pending_payment` | `refund_required` | Late payment succeeded without stock |
| `paid` | `packed` | Owner marks packed |
| `packed` | `shipped` | Owner enters the tracking number. The shipped email is queued |
| `shipped` | `delivered` | Owner marks delivered (carrier events later) |
| `paid`, `packed` | `cancelled` | Owner cancels. Refund and restock decision (`sold -= qty`, plus `stock_adjustment -= qty` if damaged) |
| `cancelled`, `refund_required` | `refunded` | Refund completed |

Terminal states: `delivered`, `refunded` (`expired` can still transition on a late payment webhook; `cancelled` from `paid`/`packed` transitions to `refunded`). Every transition is guarded in SQL (`WHERE status = :expected`) and writes an audit row.

### 3.6 API architecture

**Conventions.** JSON only. Versioned under `/api/v1`. Same-origin only (no wildcard CORS). Request bodies are limited to 8 KB. Errors use one shape: `{ "error": { "code", "message", "details" } }`. Codes: `VALIDATION_FAILED`, `DROP_NOT_LIVE`, `INSUFFICIENT_STOCK`, `PRICE_CHANGED`, `RATE_LIMITED`, `BOT_CHECK_FAILED`, `RESERVATION_EXPIRED`, `NOT_FOUND`, `UNAUTHORIZED`, `INTERNAL`. Responses include `serverNow` where time matters. Default `Cache-Control: no-store`.

| Endpoint | Purpose | Access and protection | Notes |
| --- | --- | --- | --- |
| `GET /api/v1/drop` | Current drop state and server time | Public. Edge-cached about 5 s | Cache API (`caches.default`) available on Free (verify custom-domain vs workers.dev behavior in M6) |
| `GET /api/v1/stock` | Availability per variant of the current drop | Public. Edge-cached about 5 s | Returns a state per variant (`in_stock`, `low`, `held`, `sold_out`), exact count only when 3 or fewer remain, and authoritative `priceMinor` |
| `POST /api/v1/reservations` | Create a hold from the cart | Session cookie, Turnstile (first hold of a session), rate limits, `Idempotency-Key` | Section 3.4. Response includes server-computed `shippingOptions` for the hold's max `parcel_size` |
| `GET /api/v1/reservations/current` | Read this session's hold (page reload) | Session cookie | Returns remaining time and server-computed `shippingOptions` for the hold's max `parcel_size` |
| `DELETE /api/v1/reservations/current` | Release this session's hold | Session cookie | Idempotent |
| `POST /api/v1/checkout` | Start checkout / payment session from an active hold | Session cookie (`__Host-sid`), same-origin check, 8 KB JSON limit | Strict Zod schema rejecting client-supplied prices, shipping costs, or totals. Verifies active unexpired hold (`409 RESERVATION_EXPIRED` if missing/expired), computes authoritative `subtotalMinor`, `shippingMinor`, and `totalMinor` on the server, and calls `PaymentProvider.createPayment(...)` (`FakePaymentProvider` in M8/M11, disabled in `production`; real provider in M12) |
| `POST /api/v1/webhooks/payments` | Payment provider callbacks | Signature verification | Behind `FakePaymentProvider` in M11 (disabled in `production`); real provider signature & API check in M12 |
| `GET /api/v1/orders/{token}` | Order status for the buyer | 128-bit token (SHA-256 stored), `30/min` per `ip_hash` | Masked PII; `/zamowienie/[token]` sends `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, and `Referrer-Policy: no-referrer` |
| `POST /api/v1/waitlist` | Subscribe | Turnstile, rate limits | Same response for new and existing addresses |
| `POST /api/v1/waitlist/confirm`, `POST /api/v1/waitlist/unsubscribe` | Confirm or unsubscribe | Signed/hashed token | Confirm is triggered by a button on `/lista/potwierdz` (never on GET). Unsubscribe supports both JSON `{ token }` (same-origin) from `/lista/wypisz` and RFC 8058 `application/x-www-form-urlencoded` `List-Unsubscribe=One-Click` POSTs from mail clients with an unforgeable HMAC token. Both `/lista/*` pages send `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, and `Referrer-Policy: no-referrer` |
| `GET /api/health` | Liveness and D1 check | Public, rate limited | No sensitive details |
| `/api/admin/*` | Admin actions | Cloudflare Access plus JWT check | Section 5.3 |

Cron is not an HTTP endpoint. It is a `scheduled` handler (section 3.8).

### 3.7 Managing a drop (what the owner does)

1. In the Studio, create a **Drop**: name, number, `opens_at`, `closes_at`, `announce_at`.
2. Create its **Products**: story, photos (alt text required), optional videos, and **variants** (label, price in PLN, edition size, max per order, parcel size, weight). The SKU is generated from the slug and label.
3. Preview on **staging** (it builds from drafts). Check on a phone.
4. **Publish** in the Studio. The production pipeline runs: catalog sync into D1 (converting PLN prices strictly via `Math.round(pricePln * 100)`), build, deploy. It takes a few minutes. The site now shows "opens at ..." with a countdown. Buying is still disabled.
5. At `opens_at` the server starts accepting holds. No deploy is needed.
6. During the drop use `/admin`: live stock per variant, orders, **pause sales**, **close early**, **stock correction**.
7. When sold out or closed, the drop becomes `closed` automatically. The next build moves its pieces to the archive.
8. Fulfilment: open the order, pack, create the label in the carrier panel, enter the tracking number. The shipped email goes out by itself.

**Safety rails**

- **Catalog freeze.** After a drop's `opens_at` has passed, the sync refuses to change price or edition size. To override, run the workflow manually with `allow_live_changes=true` and a written reason. The override is logged.
- **Readable diff.** The sync prints "price of SKU X: 89.00 to 99.00 PLN" before it applies anything.
- **Deploy freeze.** The production pipeline refuses to deploy while a drop is live unless forced.
- **Stale page protection.** A buyer holding an old page cannot buy at an old price. The server answers `PRICE_CHANGED` with the real numbers.

### 3.8 Background jobs

One cron trigger runs every minute (Free tier allows up to 3 Cron Triggers per Worker, minimum 1-minute interval, 10 ms CPU cap, no built-in retries) and dispatches by the clock.

| Job | When | What |
| --- | --- | --- |
| Release expired holds | Every minute | Section 3.4 release pattern |
| Process email outbox | Every minute | Send due emails, retry with backoff, dead-letter and alert |
| Drop alert | Every minute, when `announce_at <= now` and `announced_at` is empty | Queue the opening alert to confirmed subscribers |
| Reconcile | Daily, about 03:00 UTC | Run `check-invariants` (I3, I4). Alert on mismatch |
| Cleanup | Daily (`03:00 UTC`) | Automated retention cleanup (`src/lib/domain/legal.ts`): anonymize terminal orders > 6 years (2190 days), delete unreferenced expired/released holds > 30 days, sent outbox > 30 days, dead-letter outbox > 90 days, pending waitlist > 7 days, unsubscribed waitlist > 30 days, payment events > 180 days, audit log > 730 days (rate limiting is non-D1) |

**M0 spike (verified):** `@astrojs/cloudflare@15` uses `cloudflare.config.ts` (`cf/config`) instead of `wrangler.jsonc`, exposes `DB` via `import { env } from 'cloudflare:workers'` (not `Astro.locals.runtime`), and supports a custom `entrypoint` (`src/worker/entrypoint.ts`) wrapping `@astrojs/cloudflare/entrypoints/server` fetch alongside `scheduled()` in a single Worker (`586.54 KiB` uncompressed / `155.10 KiB` gzip upload; local D1 health query ~1 ms). No separate cron Worker is needed.

---

## 4. Payments, shipping, and communication

### 4.1 Payments (Stripe Poland — Gate G1 decided)

**Provider & fee envelope (PLN, JDG, 0 PLN fixed budget):**

- **Provider:** **Stripe Poland** (`0 PLN/mo` fixed fee, `0 PLN` setup).
- **Per-transaction fees (PLN, indicative — verify in Stripe Dashboard before launch):** EEA cards + Apple Pay / Google Pay ~`1.5% + 1.00 PLN` (`+1.5%` non-EEA); BLIK ~`1.6%–1.9% + 1.00 PLN`; Przelewy24 (online bank transfers via Stripe) ~`1.9% + 1.00 PLN`.
- **Checkout UX:** **Hosted Stripe Checkout redirect** (`https://checkout.stripe.com/...`). Minimal PCI scope (`SAQ A`), zero payment-form scripts (`js.stripe.com`) on `/kasa`, and zero added client JS bundle weight.
- **Methods enabled:** `card` (includes Apple Pay & Google Pay), `blik`, `p24` (Polish online bank transfers via Przelewy24), `currency=pln`, `locale=pl`.
- **Receipts & invoices:** Manual JDG invoicing / receipts outside the shop (e.g. inFakt); automated Stripe customer receipt emails are disabled in v1.

**Runtime contract (`src/lib/adapters/payments/`):**

- A payment always belongs to an **order created from an active, unexpired hold**.
- Interface `PaymentProvider` (`src/lib/adapters/payments/types.ts`): `createPayment(input)` returns `{ provider, providerRef, status, redirectUrl, mode }`; `parseWebhook(request)` verifies the signature and returns a normalized event (or `null` for verified events that should be acknowledged `200` and ignored); `getPaymentStatus(ref)`; `refund(ref, amountMinor)`.
- `StripePaymentProvider` (`src/lib/adapters/payments/stripe.ts`): zero-dependency `fetch()` + Web Crypto (`crypto.subtle`) adapter (no `nodejs_compat`, no `stripe` npm SDK).
  - Creates sessions via `POST /v1/checkout/sessions` (`mode=payment`, `currency=pln`, `locale=pl`, omitting `payment_method_types` to use **Dynamic Payment Methods** so enabled Dashboard methods — `card` + Apple/Google Pay, `blik`, `p24` — are shown dynamically without code-side lockouts, itemized `line_items` including shipping, `expires_at` = `now + 31 min` to stay safely above Stripe's `30 min` minimum, `Idempotency-Key`, and `payment_intent_data[metadata][order_id]`).
  - **One-time hold extension:** Creating an external checkout session extends the active reservation **once** (`reservations.extended_at IS NULL`) to at least `now + 32 min` via `extendReservationHoldOnce` in `src/lib/domain/inventory.ts`, preventing normal checkout sessions from racing the minute sweeper while strictly bounding holds to a single extension.
  - **Normalized events:** `payment.succeeded`, `payment.failed`, `payment.expired`, `payment.refunded`.
  - **Async payment handling (P24 / delayed):** `checkout.session.completed` with `payment_status !== 'paid'` returns `null` and does **not** fulfil the order. Fulfilment occurs only on `checkout.session.completed` (`payment_status === 'paid'`) or `checkout.session.async_payment_succeeded`.
  - **Webhook verification & confirmation:** Verify `Stripe-Signature` (HMAC-SHA-256 over `{t}.{rawBody}`, `300s` timestamp tolerance, constant-time compare across multiple `v1` rotation signatures) **before** `JSON.parse`. Confirm `payment.succeeded` status and `amount_total` via `GET /v1/checkout/sessions/{id}` **before** inserting into `payment_events` (so transient Stripe 5xx errors trigger safe webhook retries). Compare authoritative amount against `orders.total_minor`; reject mismatches with audit + owner alert. Handle duplicates, out-of-order events, and late success after expiry (re-acquire or `refund_required`).
  - **Refunds:** `POST /v1/refunds` via `payment_intent` (resolved from `cs_...` session when needed) triggered from `/admin/orders/[id]` (`markOrderRefunded`) or reflected idempotently via `charge.refunded` webhook (`metadata.order_id` fallback lookup).
- `FakePaymentProvider` (`src/lib/adapters/payments/fake.ts`): deterministic local/staging fallback when Stripe test secrets are unset; fails closed when `ENVIRONMENT === 'production'`.
- **Secrets & environment guard (`src/lib/security/env.ts`):** `STRIPE_SECRET_KEY` (`sk_live_` required in `production`; `sk_test_` only in `staging`, `sk_live_` refused in `staging`) and `STRIPE_WEBHOOK_SECRET` (`whsec_`).

**Launch blocker:** resolved in Gate `G1` / `M12` (live launch still requires owner Stripe live account verification + live secrets in `production`).

### 4.2 Shipping (Gate G2 decided — `[V20]` verified)

v1 scope (Poland only):

- **Methods:** InPost Paczkomat 24/7 (`inpost_locker`) with lazy **InPost Geowidget v5** map picker on `/kasa` (`geowidget.inpost.pl`, public token `PUBLIC_INPOST_GEOWIDGET_ID` + accessible manual locker-code fallback), and Kurier pod adres (`courier`).
- **Data captured on the order:** name, email, Polish 9-digit phone (required by InPost for SMS/app pickup notifications), and `shipping_data` (locker code + optional locker address, or courier street / postal code / city).
- **Parcel sizes & automatic gating (`[V20]` verified for 2026 InPost limits):**
  - **`XS` (InPost Mini Paczka):** max `4 × 23 × 40 cm`, max `3 kg` (`3000 g`) — `11,99 zł` (`1199`) Paczkomat, `14,99 zł` (`1499`) Kurier. Eligible **only** when every item in the cart is `XS` **and** total cart weight `<= 3000 g`; otherwise bumped automatically to at least `A`. *(Note: retail Mini Paczka labels are created via InPost Mobile app without printing.)*
  - **`A`:** max `8 × 38 × 64 cm`, max `25 kg` — `16,99 zł` (`1699`) Paczkomat, `19,99 zł` (`1999`) Kurier.
  - **`B`:** max `19 × 38 × 64 cm`, max `25 kg` — `18,99 zł` (`1899`) Paczkomat, `22,99 zł` (`2299`) Kurier.
  - **`C`:** max `41 × 38 × 64 cm`, max `25 kg` — `20,99 zł` (`2099`) Paczkomat, `25,99 zł` (`2599`) Kurier.
- **Free shipping threshold:** **InPost Paczkomat 24/7 is free (`0,00 zł`)** when `subtotalMinor >= 20000` (`200,00 zł`), computed strictly on the server in `src/lib/domain/shipping.ts`. Kurier remains paid at its parcel-size rate.
- **Single parcel per order:** The server computes effective parcel size (`C > B > A > XS`, plus `XS -> A` weight cap) across all items in the reservation/order.
- **Fulfilment in v1:** `/admin/orders/[id]` displays formatted recipient + destination, effective parcel size, total weight, and a carrier-ready copy/print block for creating labels in InPost Manager Paczek / InPost Mobile. Entering the tracking number sends the `order_shipped` email and exposes the InPost tracking link on `/admin` and `/zamowienie/[token]`.
- **Later (DEFERRED):** label creation and tracking through the carrier API, plus delivery events.

### 4.3 Email and notifications

| Email | Trigger | Recipient | Kind |
| --- | --- | --- | --- |
| Waitlist confirmation (double opt-in) | `POST /api/v1/waitlist` | Subscriber | Transactional |
| Drop alert ("opens now") | `announce_at` reached | Confirmed subscribers | Marketing |
| Order confirmation | Order becomes `paid` | Buyer | Transactional |
| Payment expired or failed (optional) | Order becomes `expired` | Buyer | Transactional |
| Shipped, with tracking | Order becomes `shipped` | Buyer | Transactional |
| Cancelled or refunded | Order becomes `cancelled` or `refunded` | Buyer | Transactional |
| Owner alerts: new order, low stock, `refund_required`, reconcile mismatch, outbox dead-letter, free-tier usage warning | Events | Owner | Internal |

**Rules**

- **Outbox.** Every email is first a row in `email_outbox`, written in the same batch as the state change that causes it. So there is never a state change without its email, nor an email without its change. A minute cron job atomically claims due rows (`status = 'sending'` with 5-minute stale-lock recovery), dispatches single emails via `POST /emails` or batches (<= 100) via `POST /emails/batch` with `Idempotency-Key`, and retries with backoff (`1 min -> 5 min -> 30 min`, 4 attempts total). Permanent `4xx` errors (except `429`) or exhausted retries transition to `dead_letter` and trigger a secondary non-email owner alert (`src/lib/http/alerts.ts`: Sentry event + optional `OWNER_ALERT_WEBHOOK_URL` POST). A unique `dedupe_key` (for example `order_confirmation:{orderId}`) prevents duplicates.
- **Templates** are plain functions (`src/lib/email/templates/`) that return HTML and a text version in Polish, with inline CSS and strict HTML escaping. They are unit/snapshot-tested. No heavy email framework, to stay inside the 10 ms free CPU limit.
- **Provider** sits behind `EmailProvider`. Production uses the Resend HTTP API through `fetch`. Local/staging without `RESEND_API_KEY` uses `LocalEmailProvider` (`workerd`-safe ring buffer + sanitized logs; `pnpm emails:export` writes `.dev/emails/*.html` for client review).
- **Domain.** Send from the real domain with SPF, DKIM, and DMARC (start with `p=none`, tighten after clean reports). Handle bounces and complaints later.
- **Marketing versus transactional.** The drop alert includes a visible unsubscribe link and RFC 8058 headers (`List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`). Order and confirmation emails contain no marketing.
- **Waitlist flow.** Subscribe creates/updates a `pending` row (with `confirm_token_expires_at` = 48h and 10-minute confirmation-email throttle via `dedupe_key`) and sends a confirmation email. The link opens `/lista/potwierdz` (`no-store`, `noindex`, `Referrer-Policy: no-referrer`) with one button, which confirms by POST. Because the click is a button, email scanners that pre-open links cannot confirm or unsubscribe anyone. The signup response is identical for new, pending, and existing addresses, so the form cannot be used to discover who is subscribed. Waitlist tokens are scrubbed from logs and Sentry envelopes. The consent text version is stored (final legal wording is DEFERRED).
- **Daily cap rule.** The drop alert must fit inside the provider's daily cap. Before launch pick a plan whose cap is at least 1.2 times the number of confirmed subscribers. The admin dashboard warns at 80 percent of the cap (Resend Free: **100/day** hard cap, 3,000/mo; Brevo Free fallback: **300/day**). Never spread one drop alert over several days.
- **Scheduling.** The opening alert is sent at `announce_at` (default `opens_at`). The owner can cancel or send it manually, and sees the recipient count first.

---

## 5. Security and compliance

### 5.1 Threat model summary

| Threat | Example | Main controls |
| --- | --- | --- |
| Overselling | Two buyers, last piece | Section 3.4: database constraints, atomic batches, tests |
| Price or quantity tampering | Edited request | Server recomputes everything. Client sends only `variantId` and `qty` |
| Stock hoarding by bots | Scripts hold all pieces | Layered anti-bot (5.4), short holds, caps |
| Admin takeover | Stolen password | No passwords: Access plus MFA at the identity provider, JWT check, allow-list, audit log |
| Forged payment callback | Fake "paid" request | Signature verification and provider API confirmation (DEFERRED) |
| Cross-site scripting, injection | Script in CMS text or query string | Strict CSP, safe rendering of rich text, parameterized queries, output encoding |
| Cross-site request forgery | Forged admin POST | Access, same-origin checks, SameSite cookies, form tokens |
| Secret leak | Key in repository or bundle | Secrets only in Wrangler and GitHub secrets, server-only env schema, secret scanning |
| Personal data leak | Emails in logs or backups | Log redaction, encrypted backups, data minimization |
| Supply chain | Malicious package | Lockfile, Dependabot, audit, few dependencies, `minimumReleaseAge: 1440` (24h delay in `pnpm-workspace.yaml`), pinned CI actions |
| Free-quota exhaustion | Flood burns the daily Worker quota | WAF outer shield, static-first design, upgrade path |
| Email abuse | Waitlist form used to spam third parties | Turnstile, double opt-in, rate limits, uniform responses |
| Clock games | Client changes its clock | Server time is authoritative |
| Order enumeration | Guessing order URLs | 128-bit tokens, hashed storage, rate limit |

### 5.2 Server-side validation rules

- Every endpoint validates input with Zod at the edge of the handler: types, lengths, ranges, and allow-lists. Unknown fields are rejected. Bodies are limited to 8 KB.
- **The client never supplies prices, totals, stock, shipping cost, or time as truth.** It sends `variantId`, `qty`, and optionally `expectedTotalMinor`, which is used only to detect price drift.
- The server derives drop state, availability, prices, shipping, totals, and order status.
- Path parameters and ids are parsed strictly (ULID, slug, or token format).
- Emails and phone numbers are normalized. Names and notes are length-limited. Text placed in emails is HTML-escaped.
- All database access uses parameterized statements through Drizzle.
- Methods and `Content-Type` are allow-listed. All mutating `/api/v1/*` routes verify same-origin (`Origin` and `Sec-Fetch-Site`). CORS is same-origin only.
- A request is refused when the drop is not live, regardless of what the UI showed.

### 5.3 Admin authentication and authorization

- A Cloudflare Access application covers `/admin/*` and `/api/admin/*` on staging and production. The policy allows only the owner's email addresses. Identity comes from one-time PIN or Google, with MFA enforced at the identity provider. Sessions are short (about 12 to 24 hours).
- The server validates the `Cf-Access-Jwt-Assertion` header on **every** admin request via pure Web Crypto RS256 JWKS verification (`src/lib/security/access-jwt.ts`, 5-minute in-memory JWKS cache with automatic refresh on unknown `kid`): signature against Access public keys at `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, `aud` equals the application tag, issuer equals the team domain, not expired (`nbf` honored if present), and the normalized `email` claim is in `ADMIN_EMAILS`. Missing or invalid means `403`. The check **fails closed** everywhere, including local dev by default (opt-in `ADMIN_DEV_EMAIL` is honored strictly when `ENVIRONMENT === 'local'` and `ACCESS_TEAM_DOMAIN` is unset — never in `staging` or `production`).
- Admin forms use POST with a 303 redirect (PRG), a same-origin check (`Origin` and `Sec-Fetch-Site`), and a stateless HMAC CSRF form token bound to the authenticated admin email + timestamp (2-hour TTL, `src/lib/security/admin-csrf.ts`). Destructive actions require explicit confirmation.
- Every state-changing action writes an `audit_log` row (actor, action, before, after).
- Admin pages and APIs send `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY`.
- Enable MFA on the Sanity (via Google or GitHub IdP with 2FA), GitHub, and Cloudflare accounts. These accounts can change prices or code, so they are as sensitive as the admin area.
- The break-glass procedure (regaining access through the Cloudflare account) is written in the runbook.

### 5.4 API protection and anti-bot during drops

**Layers, outside in**

1. **Cloudflare edge.** The free managed WAF rules, Bot Fight Mode (test in staging: it can interfere with API calls, and if it does, turn it off and rely on the other layers `[V5]`), and one WAF rate-limit rule on `/api/*`. These stop floods before they consume Worker requests.
2. **Opening gate.** The server checks time. There is no early access and no hint in the HTML.
3. **Turnstile** before a hold is created (managed mode, invisible for most people).
4. **Limits in the Worker** (table below), one active hold per session, `max_per_order` per variant, and `max_items_per_order` per drop.
5. **Short holds** (10 minutes). Hoarding bots gain little. If many holds expire unpaid, the owner is alerted and can shorten the hold or tighten checks.
6. **Post-purchase review.** The admin order list highlights suspicious patterns (the same address or phone on many orders, throwaway email domains). The owner can cancel and refund before shipping. There is no automatic profiling in v1.
7. **Later, not v1:** a randomized "lottery window" at opening, and caps per customer across drops.

**Starting limits** (tuned in M15 and M18 from real traffic)

| Endpoint | In the Worker | Notes |
| --- | --- | --- |
| `POST /api/v1/reservations` | 6 per minute per IP hash, 4 per minute per session, at most 1 active hold per session, at most 10 active holds per IP hash | The IP cap is generous because many Polish mobile users share carrier IP addresses |
| `POST /api/v1/waitlist` | 5 per hour per IP hash, one confirmation email per address per 10 minutes | Turnstile always |
| `GET /api/v1/stock`, `GET /api/v1/drop` | None (cached). The client polls at most every 15 seconds | The WAF rule protects against abuse |
| `GET /api/v1/orders/{token}` | 30 per minute per IP hash | 128-bit tokens |
| `/admin/*`, `/api/admin/*` | Access plus JWT | Audit log |

### 5.5 Transport, headers, and CSP

- HTTPS only: "Always Use HTTPS", minimum TLS 1.2. HSTS starts at a short `max-age` and ramps up to one year after a clean week. Add `includeSubDomains` only after every subdomain is confirmed HTTPS-only. No `preload` until sure.
- Headers on all responses: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` that disables unused features, `Cross-Origin-Opener-Policy: same-origin`, and `X-Frame-Options: DENY` (alongside `frame-ancestors 'none'`). Static files get them from `public/_headers`. Dynamic responses get them from code. API and admin responses also send `Cache-Control: no-store`.
- Cookies: one session cookie, `__Host-sid`, with `HttpOnly; Secure; SameSite=Lax; Path=/`. It holds only a random id. It is strictly necessary for holds and carries no tracking.

**CSP baseline** (illustrative). Roll out as `Content-Security-Policy-Report-Only` for about a week, then enforce.

```
default-src 'self';
script-src 'self' https://challenges.cloudflare.com;   # plus hashes for Astro inline scripts
style-src 'self';                                      # no inline styles: hashes or no CSS inlining
img-src 'self' data: https://cdn.sanity.io;
media-src 'self' https://cdn.sanity.io;
font-src 'self';
connect-src 'self' https://*.ingest.de.sentry.io;
frame-src https://challenges.cloudflare.com;
form-action 'self' https://checkout.stripe.com;
base-uri 'self';
object-src 'none';
frame-ancestors 'none';
upgrade-insecure-requests
```

Notes: Canonical CSP builder lives in `src/lib/security/csp.ts`. **Enforced HTTP `Content-Security-Policy` (M15):** static pages receive aggregated SHA-256 inline script & `<style>` hashes injected into `_headers` at build time via `src/lib/security/astro-csp-headers.ts`, while SSR HTML routes receive per-response Web Crypto SHA-256 hashes via `src/middleware.ts` (and API/non-HTML responses receive `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`). Inline style attributes (LQIP `background-color`) use `style-src-attr 'unsafe-inline'` while `<style>` tags stay hash-locked under `style-src-elem`. Zero `'unsafe-inline'` or `'unsafe-eval'` in `script-src` everywhere. HSTS starts at `Strict-Transport-Security: max-age=300` (ramps to `31536000` after a clean production week). Because v1 uses **Stripe Hosted Checkout redirect** (`checkout.stripe.com`), **no `js.stripe.com` script or Stripe iframe is needed on `/kasa`** — only `form-action 'self' https://checkout.stripe.com` and `Cross-Origin-Opener-Policy: same-origin-allow-popups` on `/kasa`. **InPost Geowidget v5** (`buildCspDirectives({ includeInPostGeowidget: true })`) is scoped strictly to `/kasa` (`geowidget.inpost.pl`, `*.inpost.pl`, `*.openstreetmap.org`).

### 5.6 Secrets and keys

| Secret or key | Stored in | Used for | Notes |
| --- | --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions secret | CI deploys and migrations | Scoped to the account: Workers Scripts edit and D1 edit only |
| `SANITY_READ_TOKEN` | GitHub Actions secret | Build-time draft reads for staging | Read-only |
| Sanity to GitHub dispatch token | Only in the Sanity webhook settings | Triggers the rebuild workflow | Fine-grained, single repository, Actions write only. Expires in 90 days. Rotate on a calendar reminder |
| `SESSION_HMAC_SECRET` | Wrangler secret | Hashing sessions, IPs, and tokens | Rotation invalidates open holds and tokens, so rotate between drops |
| `TURNSTILE_SECRET_KEY` | Wrangler secret | Bot check verification | Test keys in local and staging |
| `RESEND_API_KEY` | Wrangler secret | Sending email | "Sending access" permission only |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ADMIN_EMAILS` | Wrangler vars | Admin JWT validation | Not secret, but per environment |
| `SENTRY_DSN` | Wrangler var | Error reporting | Low sensitivity. `SENTRY_AUTH_TOKEN` (source maps) is a GitHub secret |
| `STRIPE_SECRET_KEY` | Wrangler secret | Stripe Checkout Sessions & Refunds API | `sk_live_` required in `production`; `sk_test_` in `staging` (`sk_live_` refused) |
| `STRIPE_WEBHOOK_SECRET` | Wrangler secret | Stripe webhook HMAC-SHA-256 verification | `whsec_` signing secret; supports rotation with multiple `v1` headers |

Rules: never commit secrets. Never give a secret a `PUBLIC_` prefix. Read secrets only on the server through a typed environment schema (`src/lib/security/env.ts`). In `production`, `resolveReservationSecrets()` enforces `SESSION_HMAC_SECRET !== IP_HMAC_SECRET` and minimum `32`-character lengths for both HMAC keys (verified by rotation tests in `tests/unit/m15-security-hardening.test.ts`). Local values live in a git-ignored `.dev.vars`, with a committed `.dev.vars.example` that has no values. CI runs secret scanning (gitleaks); GitHub's native push protection is not free on private repositories (requires GitHub Advanced Security), so CI gitleaks and pre-commit hygiene are mandatory. Use least privilege and rotate at least yearly. After any suspected leak, rotate first and investigate second.

### 5.7 Privacy by design (technical basics, not legal advice)

- Collect the minimum: for orders, name, email, phone, and locker or address. For the waitlist, email and consent record. No buyer accounts. No tracking cookies.
- Store IP addresses only as salted hashes, for rate limiting and abuse analysis.
- Logs never contain emails, names, phone numbers, or addresses. Use order ids instead.
- Backups are encrypted before they are stored (section 6.5).
- **Automated retention job:** runs daily at `03:00 UTC` via `runDataRetentionCleanup()` in `src/lib/domain/legal.ts` (periods finalized in section 5.8).
- Processors listed in `/polityka-prywatnosci`: Cloudflare, Sanity (EU Belgium), Stripe (EU), InPost (Poland), Resend (US metadata transfer with EU SCCs `[V8]`), Sentry (EU Germany), and GitHub.

### 5.8 Legal and compliance (Gate G3 finalized — technical templates)

> [!IMPORTANT]
> Legal copy shipped in `src/i18n/legal-pl.ts` is a **technical compliance template** (not formal legal advice). Before enabling live production sales in `M19`, the owner must replace every `[UZUPEŁNIJ: ...]` placeholder with exact JDG registration details and have the final documents reviewed by an accountant or lawyer.

**Locked Gate G3 decisions (`LEGAL_CONSENT_VERSION = '2026-12-21-v1'`):**

- **Legal pages (real Polish content at reserved URLs):** `/regulamin`, `/polityka-prywatnosci`, `/cookies`, `/dostawa-i-zwroty` rendered from `src/i18n/legal-pl.ts` via `src/components/sections/LegalStub.astro`.
- **Cookies & analytics:** **Strictly necessary storage only in v1** (`__Host-sid` HttpOnly session cookie + `cart:v1` localStorage; Turnstile on checkout/waitlist; InPost Geowidget on `/kasa` only when the map dialog opens). **Zero analytics or marketing scripts in v1** — Cloudflare Web Analytics and the Sentry browser SDK remain disabled in v1, so no cookie-consent popup is required. `SiteFooter` (`data-consent-slot`) displays a strictly-necessary notice linking to `/cookies`.
- **Checkout wording & proof of consent:** Submit CTA reads **`"Zamawiam z obowiązkiem zapłaty"`** (`Ustawa o prawach konsumenta` art. 17 ust. 3). A mandatory unchecked-by-default checkbox acknowledging `/regulamin` and `/polityka-prywatnosci` is enforced both client-side and server-side (`acceptedTerms: z.literal(true)` in `CheckoutInputSchema`). `orders.consent_version` (`migrations/0005_order_consent_version.sql`) and `audit_log` record `LEGAL_CONSENT_VERSION` on every order.
- **Invoicing & receipts:** Consumer receipts (`paragon / dowód zakupu`) only on `/kasa` (no NIP fields on `/kasa`; `orders.billing_data` stays in D1 for optional future use). Buyers who need a VAT invoice email support after purchase (manual inFakt JDG workflow explained in `/regulamin` and noted on `/kasa`).
- **Pricing, withdrawal & warranty:** Final gross PLN prices (Omnibus 30-day lowest-price rule documented for promotions). Standard **14-day Polish consumer right of withdrawal** with a copyable Polish model withdrawal form (`Wzór formularza odstąpienia od umowy`) on `/dostawa-i-zwroty` and referenced from `/regulamin`, plus **2-year statutory non-conformity warranty** (`niezgodność towaru z umową`) and ADR/ODR information.
- **Waitlist consent (RODO / PKE):** Double opt-in wording on `WaitlistForm.tsx` linking to `/polityka-prywatnosci`, explaining one-click unsubscribe, and recording `LEGAL_CONSENT_VERSION` in `waitlist_subscribers.consent_version`.
- **Product safety (GPSR — EU 2023/988) & licensing:** Every `/produkty/[slug]` page displays a decorative non-toy + heat (`> 55°C`) PLA care/safety notice. Magnet variants display an enhanced `10 × 2 mm` small neodymium magnet swallowing-hazard warning. Commercial-licensing status for non-original designs is noted in `/regulamin`.
- **Processors (disclosed in `/polityka-prywatnosci`):** Cloudflare (Workers, EU D1, Turnstile), Stripe (payments, EU), InPost (delivery & Geowidget, Poland), Resend (email — explicitly noting US metadata processing under EU SCCs `[V8]`), Sentry (server errors, EU Germany — no PII), Sanity (static catalog CMS, EU Belgium — no buyer data), and GitHub (code & CI — no buyer data).

**Automated data retention schedule (daily `03:00 UTC` cron, `RETENTION_DAYS` in `src/lib/domain/legal.ts`):**

| Data / Table | Retention | Action after expiry |
| --- | --- | --- |
| `orders` (terminal: `delivered`, `cancelled`, `expired`, `refunded`) | `2190` days (6 years / 5 full Polish tax years) | Anonymize buyer PII in place (`email`, `full_name`, `phone`, `shipping_data`, `billing_data`, `notes`); preserve `status` & `order_items` so `I4` stays valid |
| `reservations` + `reservation_items` (unreferenced `expired` / `released`) | `30` days | Delete child items then hold row only where no order references `reservations.id` |
| `email_outbox` (`sent`) | `30` days | Delete |
| `email_outbox` (`dead_letter`) | `90` days | Delete |
| `waitlist_subscribers` (`pending`) | `7` days | Delete (`cleanupStalePendingSubscribers`) |
| `waitlist_subscribers` (`unsubscribed`) | `30` days | Delete |
| `payment_events` | `180` days | Delete |
| `audit_log` | `730` days (2 years) | Delete |

**Launch blocker:** technical implementation done in `G3 / M14`; owner must complete `[UZUPEŁNIJ: ...]` placeholders and accountant/lawyer sign-off before real sales in `M19`.

---

## 6. Infrastructure, environments, and quality

### 6.1 Environments

| Aspect | Local | Staging | Production |
| --- | --- | --- | --- |
| URL | `localhost:4321` | `staging.<domain>` (`workers.dev` until the domain exists). Protected by Access, `noindex` | `<domain>` |
| Code source | Working tree | `main` | `production` branch |
| Database | Local D1 (file under `.wrangler/state`) | `pycshop-staging` | `pycshop-prod` |
| Content | Published plus drafts (read token) | Published plus drafts | Published only |
| Payments | `FakePaymentProvider` | `FakePaymentProvider` until M12, then provider test mode | Live mode |
| Email | Console and `.dev/emails/` | Test domain, allow-listed recipients | Live |
| Turnstile | Test keys | Test keys | Real keys |
| Secrets | `.dev.vars` | Wrangler secrets (staging) | Wrangler secrets (production) |
| Observability | Console | Sentry environment `staging` | Sentry environment `production`, uptime monitor, Web Analytics |

### 6.2 Repository, branching, and CI/CD

- One private repository. Trunk-based development: short branches, small pull requests, Conventional Commits. `main` is protected and requires green CI.
- Workflows:

| Workflow | Trigger | Steps |
| --- | --- | --- |
| `ci` | Pull request | Install with frozen lockfile, lint, `astro check`, unit and integration tests, build, Playwright E2E against a local Worker with seeded local D1, Lighthouse CI (warn until M17), secret scan, dependency audit |
| `deploy-staging` | Push to `main`, Sanity webhook (any change), manual | Apply migrations to staging D1, sync catalog (drafts), build, deploy, smoke test (`/api/health`, home) |
| `promote-production` | Manual, with approval through a GitHub Environment | Fast-forward `production` to `main` |
| `deploy-production` | Push to `production`, Sanity publish webhook, manual | Refuse if a drop is live (unless forced), export D1 backup, apply migrations, sync catalog (published), build, deploy, smoke test, automatic rollback if the smoke test fails |
| `nightly-backup` | Schedule | Export production D1, encrypt, store (section 6.5) |

- Concurrency groups prevent overlapping deploys. Staging cancels superseded runs. Production never does.
- Migrations are additive and reviewed. Production takes an export before applying.
- Rollback: Workers versioned deployments for code, D1 Time Travel (7 days on Free) for data.
- Supply chain: pin third-party actions to commit SHAs, Dependabot weekly, and `minimumReleaseAge: 1440` (24h) in `pnpm-workspace.yaml`.

### 6.3 Testing strategy

| Layer | What it covers | Tooling | Gate |
| --- | --- | --- | --- |
| Unit | Money math. Drop-state boundaries, including the exact `opens_at` second and daylight-saving dates. Validation schemas. Order-state guards | Vitest | CI blocking |
| Integration (real Worker runtime, local D1) | Reservation engine (section 3.4 list). Catalog sync: idempotent, freeze guard, never touches runtime columns. API contracts. Outbox. Admin JWT rejection | Vitest with the Workers pool | CI blocking |
| Invariants | `check-invariants` after every scenario | Script called from tests | CI blocking |
| Order lifecycle (fake provider) | Normal flow, duplicate event, out-of-order event, late payment with and without stock, cancel and restock | Vitest | Blocking from M11 |
| Webhooks (real provider) | Valid and invalid signatures, replay, idempotency | Vitest | Blocking from M12 |
| End to end | Happy path. Sold out mid-flow. Expired hold. Price changed. Mobile viewport. Keyboard only. Reduced motion. No-JS read-only render | Playwright | Blocking for critical flows |
| Accessibility | axe on every template | Playwright with axe-core | Blocking for serious and critical issues |
| Performance | Budgets from section 2.6 | Lighthouse CI | Warn first, blocking from M17 |
| Security | Header snapshot, admin access tests, cookie flags, CSP report review, dependency audit | Vitest and scripts | Blocking from M15 |
| Email | HTML and text snapshots, link checks | Vitest | CI blocking |
| Load and rehearsal | 100 virtual users browse and reserve. Assert zero oversell, latency target, error rate | k6 on staging | Before launch (M18) |

Test data uses deterministic fixtures and a fake clock for anything time-dependent.

### 6.4 Monitoring and alerting

- **Errors:** Sentry for server code (EU region if available `[V15]`). The browser SDK is optional and lazy-loaded.
- **Logs:** Workers Logs with structured JSON (`event`, `requestId`, `route`, `status`, `ms`). No personal data.
- **Uptime:** a free monitor checks `/api/health` and `/` every few minutes and alerts by email and phone push `[V15]`.
- **Business alerts** (email to the owner): `refund_required`, reconcile mismatch, outbox dead-letter, unusual hold-expiry rate, and free-tier usage above 70 percent from a weekly check.
- **Real-user performance:** Cloudflare Web Analytics is **disabled in v1** (Gate G3 decision: strictly necessary storage only, zero analytics scripts, no cookie banner). Revisit only if future business needs justify a consent flow.
- **During a drop:** keep `/admin`, the Sentry live feed, and the uptime page open.

### 6.5 Backups and recovery

- D1 Time Travel gives 7 days of point-in-time recovery on the free plan (up to 10 restores per 10 minutes).
- Nightly export of D1 (`.github/workflows/nightly-backup.yml` at `02:30 UTC` via `scripts/export-d1.ts`), encrypted with `age` (public key in CI secret `BACKUP_AGE_PUBLIC_KEY`, private key kept offline by the owner), stored as an encrypted GitHub Actions artifact for `60` days (optional R2 offload per `[V19]`). Plaintext SQL is deleted immediately after encryption. Every production migration is preceded by a manual export (`workflow_dispatch`).
- A timed restore drill (`pnpm backup:drill`, `scripts/backup-restore-drill.ts`) verifies end-to-end export → encryption (`age` or Web Crypto `RSA-OAEP-256` + `AES-256-GCM`) → decryption → scratch SQLite restore → `PRAGMA foreign_key_check` → `I1`–`I4` invariants + row-count parity.
- Targets: recovery point 24 hours (about 1 hour with Time Travel), recovery time 2 hours.
- Sanity content: export the dataset monthly. Code: GitHub is the backup, plus a local clone.
- Full operator procedures live in [RUNBOOK.md](file:///e:/Workspace/pycshop/RUNBOOK.md).

### 6.6 Drop-day runbook

| When | Do |
| --- | --- |
| T minus 7 days | Content freeze. Check staging. Rehearse if anything significant changed |
| T minus 3 days | Optional teaser to the waitlist. Confirm packaging and stock of printed pieces |
| T minus 1 day | Final preview on a phone. Check email DNS. Compare the daily email cap with subscriber count. Check free-tier usage. Confirm no deploys are planned |
| T minus 1 hour | Publish (the rebuild takes minutes) so the countdown shows. Run the production smoke test. Open `/admin` on the phone, plus the Sentry and uptime pages |
| T zero | The server opens sales automatically. Watch live stock and errors |
| During | If anything looks wrong, **pause sales first**, investigate second |
| After sell-out or close | Confirm state `closed`. Run `check-invariants`. Export orders. Start packing. Shipped emails go out as parcels leave |
| T plus 1 day | Write short post-mortem notes (what broke, what was slow, what to automate) and append them to this file |

| Problem | First action |
| --- | --- |
| Suspected oversell | Pause sales, run `check-invariants`, then review orders |
| Wrong price published | Pause sales, then use the manual override workflow with a reason |
| Site error after a deploy | `wrangler rollback`, then investigate |
| Email provider failing | Outbox retries automatically. Check the dead-letter list |
| Free daily quota exhausted | Upgrade Workers to the paid plan (minutes to do), then review the traffic source |
| Locked out of admin | Break-glass: change the Access policy from the Cloudflare account |

### 6.7 AI-assisted workflow and conventions

These rules go into `AGENTS.md` and `.github/copilot-instructions.md` in M0, so assistants follow the same constraints:

1. Read the relevant SPEC section before touching inventory, API, security, or motion code.
2. Never trust the client for price, stock, or time.
3. Only `src/lib/domain/inventory.ts` writes `reserved` and `sold`.
4. Money is integer grosz. Format only in the UI.
5. All UI text lives in `src/i18n/pl.ts`.
6. Add only the animations on the "What moves" list in section 2.5. Animate only `transform` and `opacity`. Honor reduced motion. Never animate the LCP element. No sparkle and no heavy effects.
7. No new dependency without a one-line justification (size, license, maintenance). Prefer platform APIs.
8. Every change in `src/lib/domain/` ships with tests.
9. Secrets never in code. Use the server-only environment schema.
10. Do not guess volatile facts. Mark them `[V#]` and add them to Appendix A.
11. Small pull requests. Conventional Commits.
12. Update SPEC.md when a decision changes.

Standard commands (defined in M0): `pnpm dev`, `pnpm check` (lint, typecheck, tests), `pnpm test:e2e`, `pnpm db:migrate:local`, `pnpm db:seed`, `pnpm sync:catalog`, `pnpm build`.

---

## 7. Implementation plan (MVP roadmap)

### 7.1 Working agreement

- One milestone per request. Stop when its acceptance criteria pass. Update the progress table below.
- Payments, shipping automation, and legal are separate **planning gates** (G1 to G3). Each starts with a planning session that updates this file, and only then is implemented.
- **Definition of done** for every milestone:
  1. Acceptance criteria pass, automated wherever possible.
  2. `pnpm check` and CI are green.
  3. Accessibility and performance budgets still hold (axe and Lighthouse CI).
  4. Section 5 rules are followed (validation, no secrets in code, headers).
  5. No unresolved `[V#]` is left in the touched area, or it is listed in Appendix A.
  6. SPEC.md and README are updated, including decision notes if something changed.
  7. The owner can demo the result at the staging URL.

### 7.2 Progress

| ID | Milestone | Depends on | Size | Status |
| --- | --- | --- | --- | --- |
| M0 | Accounts, scaffold, first deploy, fact verification | None | S | Done |
| M1 | Design system and site shell | M0 | M | Done |
| M2 | CMS and content pipeline | M0 | M | Done |
| M3 | Home page: hero, drop states, product stages | M1, M2 | L | Done |
| M4 | Product pages, archive, SEO | M3 | M | Done |
| M5 | Database foundation, catalog sync, observability baseline | M0 | M | Done |
| M6 | Drop state and live stock | M3, M5 | M | Done |
| M7 | Reservation engine | M5 | L | Done |
| M8 | Cart and slide-over checkout shell | M3, M6, M7 | L | Done |
| M9 | Waitlist and email foundation | M1, M5 | M | Done (SPF/DKIM/DMARC & Resend live on pyclab.pl) |
| M10 | Admin (operations) area | M5, M7 | L | Done (Cloudflare Access live on pyclab.pl) |
| M11 | Order lifecycle with the fake payment provider | M7, M8, M9, M10 | L | Done |
| G1, M12 | Payments: planning, then implementation | M11 | L | Done (live-verified on staging) |
| G2, M13 | Shipping: planning, then implementation | M11 | M | Done (live-verified on staging) |
| G3, M14 | Legal and compliance pack | M4, M9, M11 | L | Done (JDG details live on pyclab.pl; legal/accountant review before online payments) |
| M15 | Security hardening | M12, M13, M14 | M | Done (live SecurityHeaders grade A confirmed 2026-12-21) |
| M16 | Backups, alerts, and runbook | M5, M11 | M | Done (timed restore drill 121 ms; owner UptimeRobot/age key setup in RUNBOOK.md) |
| M17 | Performance and accessibility pass on real devices | M4, M8, M10 | M | Done (automated gates & 4x-CPU CLS fix complete; owner real-device QA in docs/M17-QA-CHECKLIST.md) |
| M18 | Load test and dress rehearsal | M12, M13, M15, M16, M17 | M | Done (100-VU load test 0% errors, 0 oversell, 12.5% free-tier cap; human staging rehearsal before M19) |
| M19 | Production launch | M14, M18 | M | Done (live on https://pyclab.pl in hand-to-hand direct-contact mode 2026-12-22; Stripe Live deferred) |

Size: S is under one working session, M is one to two, L is two to four. The default order is numeric. Front-end and back-end tracks (M1 to M4 and M5 to M7) can be swapped.

### 7.3 Milestones

**M0. Accounts, scaffold, first deploy, fact verification**
- *Owner tasks:* private GitHub repository; free Cloudflare account; Sanity account; decide brand name and buy the domain (Appendix B, question 1). A placeholder name is acceptable at this stage.
- *Deliverables:* Astro (`7.5`) with strict TypeScript (`5.9`), Tailwind (`4.3` via `@tailwindcss/vite`), Preact (`11.3`); ESLint, Prettier, `astro check`; Vitest (`5.1` + `@cloudflare/vitest-plugin`) and Playwright (`1.66`) with one smoke test each; `cloudflare.config.ts` (`cf/config`); CI (lint, typecheck, tests, build, gitleaks); automatic deploy to staging; `AGENTS.md` and `.github/copilot-instructions.md` (section 6.7); README with commands; `.dev.vars.example`; an empty staging D1 database bound to the Worker.
- *Verification:* Appendix A items V1–V6, V11, V12, V16, V17 verified against official docs/registries and recorded in this file.
- *Spike (completed):* (a) D1 access confirmed via `import { env } from 'cloudflare:workers'`, (b) `scheduled()` handler confirmed in the same Worker via `entrypoint: './src/worker/entrypoint.ts'`, (c) live staging Worker upload is `593.43 KiB` (`155.46 KiB` gzip) with `17 ms` startup vs 64 MiB limit; local `workerd` D1 query takes ~1 ms vs 10 ms Free CPU cap.
- *Acceptance:* Passed (`2026-12-17`). Local `pnpm check` and `pnpm test:e2e` pass, PR CI is green, and live staging (`https://pycshop-staging.krepiec15.workers.dev`) serves the Polish placeholder at `/` and `200` `{"ok":true,"db":"ok"}` at `/api/health` against EU `pycshop-staging` D1.

**M1. Design system and site shell**
- *Deliverables:* tokens (`src/styles/tokens.css`: cool tactile Neumorphism color, type scale, spacing, radii, static shadows, motion), `motion.css`, `base.css`. Self-hosted `Plus Jakarta Sans Variable` (`latin` + `latin-ext`, `49,076` bytes in 2 WOFF2 files) with adjusted fallback metrics. `BaseLayout`, `SiteHeader`, `SiteFooter`, `SkipLink`, UI primitives (`Button`, `Badge`, `Dialog`, `Icon`, `VisuallyHidden`). `reduced-motion` and `Reveal` utilities. `404` and `500` pages. Non-production `/dev/components` gallery (404 in production). `scripts/check-contrast.ts`.
- *Acceptance:* Passed (`2026-12-17`). `scripts/check-contrast.ts` passes all 20 WCAG 2.1 AA pairs and font budget; Playwright + `@axe-core/playwright` (`4.14.1`, MPL-2.0) finds zero serious/critical issues across `/`, `/404`, `/dev/components`; zero horizontal overflow across `320`, `360`, `768`, `1280` px; `CLS = 0`; keyboard tab order, `<dialog>` `Esc`/focus restoration, and `prefers-reduced-motion` verified. Base CSS is `6.29 KB` gzip.

**M2. CMS and content pipeline**
- *Deliverables:* Isolated Sanity Studio (`studio/`) with schemas `siteSettings`, `drop`, `product` (with `variants[]` + `linkedPhotoKey`), `project`, `page` and Studio validation rules. Build-time Zod-validated GROQ query layer (`src/lib/cms/`), Vite virtual snapshot module (`src/lib/cms/vite-snapshot-plugin.ts`, zero tokens or Sanity API fetchers in the Worker bundle) with GROQ `null` normalization, `@sanity/image-url` media builder, Appendix C demo fixtures + SVG placeholders (`public/images/demo/`), static `/catalog.json`, `MediaImage`, `MediaVideo` + `src/lib/motion/video.ts`, `scripts/seed-sanity.ts`, and `sanity-change` `repository_dispatch` trigger in `deploy-staging.yml`.
- *Acceptance:* Passed (`2026-12-18`). Zod validation catches missing alt text, `< 2000 px` photos (verified live against `wbbjqt44`), non-cent prices, duplicate SKUs, overlapping drop windows, oversized/long videos, and GROQ nulls (`17/17` unit tests passing); blocking `sanity.io` at runtime leaves `/dev/components` and `/catalog.json` functional (`7/7` Playwright + axe tests passing); Sanity Studio deployed for project `wbbjqt44`, `sanity-change` webhook triggers automatic green GitHub staging rebuilds within ~1 minute, and live `https://pycshop-staging.krepiec15.workers.dev/catalog.json` serves `"source":"sanity"`.

**M3. Home page: hero, drop states, product stages**
- *Deliverables:* static hero with drop status block and scroll cue. Per-product scrollytelling stages (`Reel` and `ProductChapter`, sticky on large screens, stacked on phones) with the one-time **product entrance** animation and **smooth photo switching** (crossfade, keyboard, swipe on touch). Responsive images with placeholders. Video component (lazy, pause control, reduced-motion aware). Build-time drop states fed by fixtures.
- *Acceptance:* Passed (`2026-12-18`). Pure domain modules (`money.ts`, `drop-state.ts`) and `reel.ts` helpers unit-tested (`31/31` Vitest unit tests, `2/2` D1 integration tests). All 6 drop states (`none`, `upcoming`, `live`, `paused`, `sold_out` + `onlyHeld`, `closed`) reviewable on `/dev/states` (404 in production). Measured gzip budgets: `reel.ts` `1.73 KB` (<= 4 KB), lazy `GalleryViewer` `1.83 KB` (<= 10 KB), initial home JS `18.39 KB` (<= 70 KB), CSS `7.35 KB` (<= 25 KB). Playwright + axe (`13/13` passing) verifies LCP preload + `fetchpriority="high"`, zero horizontal overflow across `320`/`360`/`768`/`1280` px, `CLS <= 0.02`, zero `GalleryViewer` JS on initial load, keyboard nav & focus return, `VariantSelector` price update without scroll jump, reduced-motion plain flow, and full no-JS rendering. Live Sanity `wbbjqt44` build verified in `none` portfolio mode. Real-device mid-range Android 10s scroll trace and Lighthouse CI threshold gate remain scheduled for M17.

**M4. Product pages, archive, SEO**
- *Deliverables:* `/produkty/[slug]` with `Reel`, `PhotoGrid`, `GalleryViewer`, specs, and story. `/archiwum` and detail pages. Metadata, Open Graph, JSON-LD, sitemap, robots. Optional plain page crossfade (cross-document View Transitions), kept only if it passes the motion budget on a mid-range phone.
- *Acceptance:* Passed (`2026-12-18`). All public templates built statically: `/produkty/[slug]` (with `Reel`, `#buy-box`, `#photos` + lazy `GalleryViewer`, specs, magnet note, mobile sticky action bar), `/archiwum` & `/archiwum/[slug]` (ended drops with `"Zakończono"` + portfolio projects, graceful empty state), `/o-mnie`, and reserved legal routes (`/regulamin`, `/polityka-prywatnosci`, `/cookies`, `/dostawa-i-zwroty`). Pure SEO helpers (`src/lib/seo/structured-data.ts`, zero new deps) emit canonical URLs, `1200×630` hotspot-cropped Open Graph / Twitter metadata, `Organization`/`WebSite`/`BreadcrumbList`/`Product`+`Offer` JSON-LD (availability mapped from drop state), staging `noindex`, public-only `/sitemap.xml`, and mode-aware `/robots.txt`. Cross-document View Transitions deferred off in v1 per §2.5. Verified: `37/37` Vitest unit tests, `2/2` D1 integration tests, `24/24` Playwright E2E tests (axe WCAG 2.1 AA, zero horizontal overflow across `320`/`360`/`768`/`1280` px, JSON-LD parsing, `#photos` `GalleryViewer`, sitemap/robots rules, internal link checker with 0 broken links), and live Sanity `wbbjqt44` build (12 routes). Lighthouse CI score gate remains scheduled for M17.

**M5. Database foundation, catalog sync, observability baseline**
- *Deliverables:* D1 databases for staging and production. Drizzle schema and migrations including all `CHECK` constraints. Seed script. `sync-catalog` with readable diff, freeze guard, and no writes to runtime columns. `/api/health`. Sentry on the server. Structured logging.
- *Acceptance:* Passed (`2026-12-18`). `SPEC.md` §§3.2, 3.3, 3.7, and `[V15]` reconciled before implementation. Full 13-table Drizzle schema (`src/db/schema.ts`, `src/db/client.ts`) and `migrations/0001_initial.sql` (including all `CHECK` constraints `I1`/`I2` and `reservations_due`/`session`/`ip` indexes) apply cleanly from empty D1 locally (`pnpm db:migrate:local` on staging UUID `f28b8211-bd91-400e-bb4e-d2a76c58beda`) and automatically in `deploy-staging.yml` on push to `main`. Pure `catalog-sync.ts` engine + `scripts/sync-catalog.ts` (`node:sqlite` for local, `cf d1 query <uuid>` for remote) + `scripts/seed-dev.ts` verified idempotent on second run (`Catalog sync: no changes (idempotent).`), freeze guard blocks post-`opens_at` price/edition edits unless explicitly overridden with reason (audit-logged), removed variants soft-deactivate (`is_active = 0`), and runtime/admin columns (`sold`, `reserved`, `stock_adjustment`, `sales_enabled`) are preserved. Zero-dependency PII-scrubbed structured logger, error formatter, `withApiHandler`, and Sentry v7 EU Envelope client (`src/lib/http/sentry.ts`) wired into `/api/health` and `scheduled.ts` (live Sentry event delivery activates once owner sets `SENTRY_DSN` secret). Verified: `47/47` Vitest unit tests, `6/6` `workerd` D1 integration tests (including `CHECK` oversell & negative-counter rejections), `89` files `astro check` 0 errors/warnings/hints, `24/24` Playwright E2E tests.

**M6. Drop state and live stock**
- *Deliverables:* pure `getDropState`. `GET /api/v1/drop` and `GET /api/v1/stock` with short caching. Islands `DropStatus` (countdown using the server-clock offset) and `StockBadge`. Polling rules from section 2.11.
- *Acceptance:* Passed (`2026-12-18`). Pure `getDropState` (incl. `closedEarlyAt`), `selectCurrentDrop`, `computeEdgeCacheMaxAge`, and `classifyVariantStock` (`<= 3` exact count rule) verified across `55/55` Vitest unit tests including exact `opens_at`/`closes_at` second boundaries and Europe/Warsaw spring/autumn DST dates. Public `GET /api/v1/drop` and `GET /api/v1/stock` endpoints use Cloudflare Cache API (`caches.default`) with `5s` TTL clamped near `opens_at`/`closes_at` (gracefully bypassed when unavailable on `workers.dev`/local) and log `rowsRead` (`19` rows/snapshot on seeded drop) + `sqlDurationMs` (`0–1 ms`) (`8/8` `workerd` D1 integration tests passing). Shared `live-drop-store.ts` (`0.92 KB` gz) + `server-clock.ts` drive `DropStatus.tsx` (`1.57 KB` gz, `aria-hidden` digits + accessible text) and `VariantSelector.tsx` / `StockBadge.tsx`: Playwright (`27/27` across suite) confirms `upcoming` flips to `live` automatically without reload, polling stops when `sold_out` (no holds), and `CLS <= 0.02`. Home JS `22.53 KB` gz (`<= 70 KB`), CSS `7.58 KB` gz (`<= 25 KB`).

**M7. Reservation engine**
- *Deliverables:* domain functions from section 3.4. `/api/v1/reservations` endpoints. Session cookie. Idempotency. Turnstile and rate limiting (test keys outside production). Cron sweeper. `check-invariants` script.
- *Acceptance:* Passed (`2026-12-19`). `SPEC.md` §§3.4, 3.8, 5.2, and `[V9]` reconciled before implementation; additive migration `0002_reservation_payload_hash.sql` applied locally and queued for staging deploy. Exclusive inventory writer `src/lib/domain/inventory.ts` (`100%` Stmts, **`93.54%` Branch**, `100%` Funcs, `100%` Lines via `@vitest/coverage-v8@5.1.2`), Web Crypto HMAC/daily IP hash (`src/lib/security/hmac.ts`), `__Host-sid` session cookie + `Origin`/`Sec-Fetch-Site` + `8 KB` body limit (`src/lib/http/session.ts`), Turnstile adapter (`src/lib/adapters/turnstile.ts`), non-D1 rate-limiting adapter (`src/lib/adapters/rate-limit.ts`), `/api/v1/reservations` (`POST`) & `/api/v1/reservations/current` (`GET`/`DELETE`), minute cron expired-hold sweeper (`src/worker/scheduled.ts`), and `scripts/check-invariants.ts`. All 8 required tests pass on real `workerd` + Miniflare D1 (`14/14` integration tests incl. **100 parallel reserves -> 1 success / 99 `INSUFFICIENT_STOCK`**, multi-item rollback, cron + reserve expiry release, idempotency replay/mismatch, **60 randomized property-based ops**, price drift, and `CHECK` rejection of `stock_adjustment` below `sold + reserved`), `64/64` Vitest unit tests, `113` files `astro check` 0 errors/warnings/hints, and `28/28` Playwright E2E tests.

**M8. Cart and slide-over checkout shell**
- *Deliverables:* client cart store. Drawer in a native `<dialog>`. Quantity controls. Stock-aware messages. Hold timer. Price-changed flow. `/kasa` shell with contact details and shipping choice. `FakePaymentProvider` with a "Pay (test)" button.
- *Acceptance:* complete keyboard-only and screen-reader pass. End-to-end flows: add, checkout, timer, expiry, and friendly recovery. A sold-out-during-checkout case is handled. Works at 360 px. Opening and closing the drawer causes no layout shift. The cart survives a reload. Tampered localStorage cannot change prices.

**M9. Waitlist and email foundation**
- *Deliverables:* `EmailProvider` (Resend and a local log transport). Outbox and cron processing. Polish templates. Double opt-in waitlist with confirm and unsubscribe pages. Turnstile and rate limits. Email DNS (SPF, DKIM, DMARC) on the real domain.
- *Acceptance:* signup sends a confirmation. Confirming activates the subscription. The unsubscribe link works and is signed. The form never reveals whether an address is already subscribed. Duplicate sends are prevented. A failed send retries and then dead-letters with an alert. Snapshot tests pass. Emails render correctly in Gmail and one other client (manual check).

**M10. Admin (operations) area**
- *Deliverables:* Access application and Worker-side JWT validation. Pages: dashboard, orders (list and detail), stock correction, drop pause and close, waitlist (count, export, alert preview), audit log. Phone-friendly layout.
- *Acceptance:* requests without a valid Access header or with a non-allow-listed identity are rejected (automated test with missing and forged headers). Every state-changing action writes an audit row. No admin route works without Access. The area is usable on a phone.

**M11. Order lifecycle with the fake payment provider**
- *Deliverables:* order creation from a hold. State machine. Buyer status page `/zamowienie/[token]`. Emails: confirmation, shipped, cancelled. Late-payment and `refund_required` paths. Nightly reconcile job. Owner alerts.
- *Acceptance:* the full journey runs on staging with the fake provider. Reconcile reports zero drift after the scenario suite (normal, duplicate event, out-of-order, late payment with stock, late payment without stock, cancel with restock). Every state change is audited. Each email is sent exactly once per event.

**G1, M12. Payments** (launch blocker). Planning session first (section 4.1 inputs). Then implement the provider adapter, webhook endpoint, refunds, test matrix, and CSP changes.

**G2, M13. Shipping** (launch blocker for at least the manual flow). Planning first. Then the locker map widget in checkout, the label and tracking workflow (manual first, API later), and CSP changes.

**G3, M14. Legal and compliance pack** (launch blocker). Planning first (section 5.8). Then documents and pages, checkout wording, consent flows, analytics decision, invoicing and tax handling, and retention.

**M15. Security hardening**
- *Deliverables:* CSP from report-only to enforced. Header snapshot tests. Rate limits tuned from staging logs. Dependency audit. Secrets inventory and a rotation test. Threat-model walkthrough (section 5.1) with basic abuse tests.
- *Acceptance:* header test suite is green. No `unsafe-inline` for scripts. A free external header scan gives a grade of A or better.

**M16. Backups, alerts, and runbook**
- *Deliverables:* uptime monitor and alert routing. Nightly encrypted export. Restore drill. Final runbook (section 6.6).
- *Acceptance:* the restore drill succeeds into a scratch database and is timed. A test alert reaches the owner's phone.

**M17. Performance and accessibility pass**
- *Deliverables:* Lighthouse CI budgets switched to blocking. Screen-reader passes (NVDA, VoiceOver). Low-end Android test.
- *Acceptance:* all section 2.6 budgets met. The accessibility checklist is signed off.

**M18. Load test and dress rehearsal**
- *Deliverables:* k6 script (100 virtual users). A staging rehearsal drop with 5 to 10 friends using test payments. Runbook followed from start to finish.
- *Acceptance:* zero oversell, latency within target (measure and set the p95 target), error rate under 1 percent. The extrapolated Worker request usage stays under the free cap, or the upgrade decision is recorded.

**M19. Production launch**
- *Deliverables:* domain and DNS, Access policy, production secrets, production migrations, smoke test, soft launch (waitlist only), first drop, post-drop review.
- *Acceptance:* the launch checklist is complete, the first live drop is monitored, and retrospective notes are added to this file.
- *Status / Launch summary (2026-12-22):* `https://pyclab.pl` is live on Cloudflare Worker `pyclab` + EU D1 `pyclab-prod`, with Cloudflare Email Routing + Resend (`kontakt@pyclab.pl`), Cloudflare Access (`/admin`), Turnstile, SecurityHeaders.com Grade A, 2 UptimeRobot Free monitors (`/` and `/api/health`), real `Drop #01 - ŚWIĄTECZNY PLASK` (5 products), and reversible hand-to-hand direct-contact mode (`PUBLIC_DIRECT_CONTACT_MODE=1`) offering both the built-in Resend inquiry modal (`POST /api/v1/inquiries`) and pre-filled `mailto:` links on `kontakt@pyclab.pl` (verified live on desktop and mobile). Stripe Live (`PUBLIC_DIRECT_CONTACT_MODE=0`), the 7-day HSTS ramp (`300 -> 31536000`), and `T+1d` Drop #01 retrospective notes remain scheduled post-launch follow-ups.

### 7.4 Ideas for later (not scheduled)

Numbered editions ("No. 7 of 20") assigned at fulfilment; randomized lottery window at opening; per-customer caps across drops; dark mode; English version and EUR; discount codes; back-in-stock alerts; carrier API automation; R2 video offload; buyer accounts; free merchant listings in search; generated Open Graph images; interactive 3D viewer (declined for now).

**Next steps (post-launch):** after 7 clean days (`~2026-12-29`), ramp HSTS `max-age=300 -> 31536000`; append `T+1d` Drop #01 retrospective notes; and when moving beyond hand-to-hand sales, complete accountant/lawyer legal review, enable Stripe Live, and set `PUBLIC_DIRECT_CONTACT_MODE=0`.

---

## 8. Deferred work register

| Area | What is deferred | Hook already in this spec | Needed before launch |
| --- | --- | --- | --- |
| Payments | Provider, methods, fees, checkout experience, webhooks, refunds, receipts | **Resolved in G1 / M12:** Stripe Poland Hosted Checkout (`checkout.stripe.com`), `card`/`blik`/`p24`, one-time hold extension, API confirmation, refunds, manual JDG invoicing (inFakt) | Done in code (live keys needed for M19) |
| Shipping automation | Carrier API labels, tracking events, courier option, final price table | **v1 manual flow resolved in G2 / M13:** `XS` Mini / `A` / `B` / `C` size & weight gating, free Paczkomat `>= 200 zł`, lazy Geowidget v5 modal on `/kasa`, carrier-ready copy block + tracking link | Manual flow done; API automation post-v1 |
| Legal and compliance | Documents, checkout wording, withdrawal handling, consent, cookies and analytics, invoicing, VAT and fiscal handling, retention, processors, product safety | **Resolved technically in G3 / M14:** Polish legal pages (`2026-12-21-v1`), `"Zamawiam z obowiązkiem zapłaty"`, mandatory `acceptedTerms` + `orders.consent_version`, GPSR warnings, strictly-necessary cookies only, automated retention cron | Owner `[UZUPEŁNIJ]` details + legal/accountant sign-off before M19 |
| Analytics | Whether to enable Cloudflare Web Analytics in production, and under which consent model | **Resolved in G3:** disabled in v1 (zero analytics scripts, no cookie banner) | No |
| Invoices | Invoice generation and delivery, buyer tax identification fields | **Resolved in G3:** consumer receipts on `/kasa`; manual VAT invoice via email/inFakt (`orders.billing_data` kept for future use) | No |
| Internationalization | Other languages and currencies | Single UI dictionary, currency column | No (post-launch) |

---

## 9. Risk register

| ID | Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- | --- |
| R1 | A free-tier limit is hit during a drop (Workers requests or CPU, D1, email) | Medium | High | Static-first design, cached endpoints, WAF shield, measurement in M6 to M9 and M18, weekly usage check, documented upgrade (Workers Paid is USD 5/month base + usage) |
| R2 | A free plan's commercial-use terms differ from the assumption (Cloudflare, Sanity, Resend) | Medium | High | Cloudflare Workers Free & Sanity Free commercial use verified; Resend Free (`100/day`, `3k/mo`) & Brevo Free (`300/day`) verified in M9. Adapters and listed alternatives limit switching cost |
| R3 | Astro and the Workers adapter lack something needed (scheduled handler, CPU headroom) | Low (resolved in M0) | Medium | M0 spike confirmed single-Worker `scheduled()` support and ~155 KiB gzip bundle; separate cron Worker remains a clean fallback |
| R4 | Overselling bug | Low | Very high | Database constraints, atomic batches, property tests, nightly invariants, pause switch |
| R5 | Bots hoard stock | Medium | Medium | Layered defenses (5.4), short holds, manual review before shipping |
| R6 | Daily email cap is smaller than the waitlist | Medium | Medium | Cap rule in 4.3, admin warning, switch provider or plan |
| R7 | Payments or legal planning drags on | Medium | High | G1 to G3 are launch blockers in the roadmap. No real sales before they finish |
| R8 | Solo-maintainer overload or AI-generated complexity | Medium | Medium | Small milestones, proven technology, rules in 6.7, tests as a safety net |
| R9 | D1 outage or regression | Low | High | Backups, Time Travel, restore drill. Turso as a portable fallback (same SQL dialect) |
| R10 | Poor email deliverability from a new domain | Medium | Medium | SPF, DKIM, DMARC, low-volume warm-up, simple templates, seed tests |
| R11 | Newer CSS features are unsupported in some browsers | Low | Low | Progressive enhancement only |
| R12 | Sanity downtime or plan change | Low | Low | Runtime independence, content baked in, Keystatic as the alternative |
| R13 | Account takeover (GitHub, Cloudflare, Sanity) | Low | Very high | MFA everywhere, scoped tokens, audit logs, break-glass procedure |
| R14 | Image or video bandwidth exceeds a free quota | Low to medium | Medium | Media budgets (2.7), R2 offload `[V19]` |

---

## 10. Glossary

| Term | Plain meaning |
| --- | --- |
| Static site, prerendering | Pages are built ahead of time into plain files. Fast and cheap to serve |
| On-demand (server) route | A page or API that runs code for each request |
| Edge | Servers close to the visitor, run by the hosting provider |
| Worker | A small program that runs on the edge (Cloudflare's server code) |
| Island | A small interactive component on an otherwise static page |
| CMS | The editing tool for content (texts, photos). Here: Sanity |
| D1, SQLite | A small relational database. D1 is Cloudflare's hosted version |
| Migration | A versioned change to the database structure |
| Webhook | A call one service makes to another when something happens |
| Idempotent | Doing it twice has the same effect as doing it once |
| Race condition, overselling | Two actions at the same time breaking a rule, such as selling the last piece twice |
| Hold (reservation) | Temporarily setting stock aside for one buyer during checkout |
| `CHECK` constraint | A rule the database enforces on every write |
| Batch (transaction) | Several database statements that succeed or fail together |
| Core Web Vitals | Google's speed and stability metrics: LCP (loading), CLS (layout shift), INP (responsiveness) |
| LQIP | Low-quality image placeholder shown while the real image loads |
| CSP | Content Security Policy: a header that limits what a page may load or run |
| WAF | Web application firewall: filters bad traffic before it reaches the app |
| Rate limiting | Capping how often someone can call an endpoint |
| Turnstile | Cloudflare's privacy-friendly bot check |
| Access | Cloudflare's login gate placed in front of private pages |
| JWT | A signed token proving who the user is |
| CI/CD | Automatic testing and deployment |
| Staging | A private copy of the site for rehearsal |
| Runbook | A checklist for operating and fixing the system |
| ULID | A sortable unique id |
| HMAC | A keyed hash used to hide identifiers or sign tokens |
| SPF, DKIM, DMARC | DNS records that prove emails really come from your domain |
| WCAG | The web accessibility guidelines. Target: 2.1 level AA |
| `prefers-reduced-motion` | A system setting where people ask sites to limit animation |
| Progressive enhancement | Basic function everywhere, extras where the browser supports them |
| Double opt-in | Subscribers confirm their address from an email before being added |
| Outbox | A database table that queues emails so none are lost or duplicated |

---

## Appendix A. Facts to verify (the `[V#]` tags)

Verify each item against official documentation in M0 (or when its area is first built), correct the text, and remove the tag.

| ID | Fact to verify | Where it matters |
| --- | --- | --- |
| V1 | **Verified (M0/M6):** Workers Free: 100k req/day, 10 ms CPU, 50 subrequests, 128 MB RAM, 64 MiB uncompressed script cap (3 MB gzip cap removed); static assets free & unlimited (20k files, 25 MiB/file); Cache API (`caches.default`) wrapped safely in `src/lib/http/cache.ts` (bypasses cleanly on local/`workers.dev`) | D2, D6, 1.2, 3.6, 6.2 |
| V2 | **Verified (M0):** Workers Free permits commercial use; Free allows up to 3 Cron Triggers per Worker, min 1-minute interval, 10 ms CPU, no built-in retries | D6, 3.8 |
| V3 | **Verified (M0):** D1 Free: 5M reads/day, 100k writes/day, 5 GB total (max 500 MB/DB, 10 DBs), 50 queries/invocation; Time Travel 7 days (10 restores/10 min); read replication & export tested in M5/M16 | D7, 3.4, 6.5 |
| V4 | **Verified (M0):** D1 `db.batch()` is atomic with rollback and counts as 1 query; no interactive `BEGIN/COMMIT` from Workers (`CHECK`/trigger behavior verified in M5/M7) | 3.4 |
| V5 | **Partially verified (M0):** Workers Rate Limiting binding (`ratelimits`) and SQLite-backed Durable Objects (5 GB, 100 classes) are available on Free. Still verify exact Free WAF rate-limit rule count and Bot Fight Mode behavior in M7/M15 | D13, 5.4 |
| V6 | **Verified (M0):** `@astrojs/cloudflare@15` uses `cloudflare.config.ts` (`cf/config`), `import { env } from 'cloudflare:workers'`, and supports custom `entrypoint` with `scheduled()` in one Worker | D2, 3.8 |
| V7 | **Verified (M2):** Sanity Free permits commercial use (hard cap -> HTTP 402): 20 seats, 2 public datasets, 10k docs, 250k API req/mo, 1M API CDN req/mo, 100 GB bandwidth & 100 GB storage; Content Lake in GCP EU (Belgium); MFA via Google/GitHub IdP; free hosted Studio | D8, 1.2, 5.3 |
| V8 | **Verified (M9):** Resend Free ($0/mo): 3,000 emails/mo, hard cap 100 emails/day (resets 00:00 UTC, sending stops at cap), 3 verified domains, 1 webhook, 10 req/s, `POST /emails/batch` up to 100 emails/call, `Idempotency-Key` (<= 256 chars, 24 h cache). Paid multi-region adds `eu-west-1` sending (Pro $20/mo, 50k/mo, no daily cap); account/API metadata is stored in US (note for G3 GDPR DPA). Brevo Free ($0/mo): 300 emails/day combined marketing + transactional (1,000 retry buffer) fallback | D11, 4.3 |
| V9 | **Verified (M7):** Turnstile Free: unlimited challenges/verifications, up to 20 widgets/account, 10 hostnames/widget, 7-day analytics, 5-minute single-use tokens (`POST https://challenges.cloudflare.com/turnstile/v0/siteverify`), official test keys (`1x00000000000000000000AA` pass, `2x00000000000000000000AB` fail) | D12 |
| V10 | **Verified (M10):** Cloudflare Zero Trust Free supports up to 50 users/seats ($0/mo), One-Time PIN / Google / GitHub IdPs (MFA enforced at IdP), path-based policies (`/admin/*`, `/api/admin/*`), and RS256 `Cf-Access-Jwt-Assertion` verifiable against `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` JWKS (validated via pure Web Crypto in `src/lib/security/access-jwt.ts`) | D14, 5.3 |
| V11 | **Verified (M0):** `@starting-style` is Baseline Widely Available; cross-document View Transitions in Chromium & Safari 18.2+; `Save-Data` / `navigator.connection` Chromium-only (use as progressive enhancement) | D5, 2.5, 2.8 |
| V12 | **Verified (M0):** Pinned versions: Node `24.20`, pnpm `12.29` (`minimumReleaseAge: 1440`), Astro `7.5`, `@astrojs/cloudflare` `15.0`, Tailwind `4.3` (`@tailwindcss/vite`), TypeScript `5.9`, Vitest `5.1` (`@cloudflare/vitest-plugin` `1.12`), Playwright `1.66` | D4, D17, 5.1, 6.2 |
| V13 | `motion` package size for the functions used; GSAP license terms for commercial use | D5 |
| V14 | Reasons for rejected options: Vercel Hobby non-commercial terms; Next.js on Workers bundle limits; Supabase free-plan pausing; Payload hosting needs | 1.1 |
| V15 | **Verified (M5/M16):** Sentry Free Developer plan supports EU data residency (`*.ingest.de.sentry.io`, 5k errors/mo hard cap drops excess with no overage billing). Using a zero-dependency PII-scrubbed Sentry v7 Envelope `fetch()` client (`src/lib/http/sentry.ts`) instead of `@sentry/cloudflare`. UptimeRobot Free verified: up to `50` monitors, `5-min` check interval, HTTP/HTTPS + keyword checks (`"ok":true`), email + mobile push alerts, `90-day` history, commercial use permitted. Cloudflare Web Analytics disabled in v1 per Gate G3 | D15, 6.4 |
| V16 | **Verified (M0):** GitHub Actions Free private repo: 2,000 Linux min/month (Windows 2x, macOS 10x); native Push Protection is not free on private repos (rely on CI `gitleaks`) | D16, 5.6 |
| V17 | **Verified & resolved (M0/M15):** Astro 7.5 `security.csp` emits `<meta>` only (cannot enforce `frame-ancestors` or satisfy HTTP header scanners). Implemented enforced HTTP header CSP with SHA-256 hashes via `src/lib/security/csp.ts`, build-time `_headers` injection (`src/lib/security/astro-csp-headers.ts`), and SSR middleware (`src/middleware.ts`); typed server env via `src/lib/security/env.ts` + `cloudflare:workers` | 2.6, 5.5 |
| V18 | **Verified (M2):** Sanity image CDN supports `auto=format` (AVIF/WebP; initial AVIF may serve WebP while encoding), auto-extracted LQIP & dominant color metadata, `crop` & `hotspot` via `@sanity/image-url`, and `Range` requests on `sanity.fileAsset` videos | D10, 2.7 |
| V19 | **Verified (M16):** Cloudflare R2 Free: `10 GB-month` Standard storage, `1M` Class A ops/mo, `10M` Class B ops/mo, `$0` egress. v1 uses encrypted `.sql.age` GitHub Actions artifacts (`60`-day retention) with R2 as optional offload | D10, 6.5 |
| V20 | **Verified (M13):** InPost Geowidget v5 (`https://geowidget.inpost.pl/inpost-geowidget.{js,css}`, `<inpost-geowidget>`, `onpointselect`, free domain-scoped public token from `manager.paczkomaty.pl`, CSP scoped to `/kasa` only). 2026 sizes: Mini `XS` (`4×23×40 cm`, max `3 kg`, retail `11,49 zł` Paczkomat / `14,49 zł` Kurier via InPost Mobile app), `A` (`8×38×64 cm`, `16,49/19,49`), `B` (`19×38×64 cm`, `18,49/20,49`), `C` (`41×38×64 cm`, `20,49/25,49`, max `25 kg`). Phone number required for Paczkomat pickup notifications | D21, 3.2, 4.2 |

## Appendix B. Open questions for the owner

| # | Question | Needed by |
| --- | --- | --- |
| 1 | Brand name and domain name | M0 (email DNS, Access, Turnstile need a domain) |
| 2 | Visual direction: references you like, typography feel, color mood | M1 (Done: cool tactile Neumorphism + Plus Jakarta Sans Variable) |
| 3 | Photography and video plan: who shoots, backgrounds, images per product | M2 |
| 4 | Drop rhythm: how often, which day and hour, typical number of designs and units | M2, M6 |
| 5 | Purchase limits: maximum per order for each variant and for the whole drop | M7 |
| 6 | Hold length preference (default 10 minutes) | M7 |
| 7 | Support: who answers buyer emails, and which address | M9 |
| 8 | Expected waitlist size at launch (affects the email daily cap) | M9 |
| 9 | Shipping: carriers, packaging sizes per product, flat prices | G2 |
| 10 | About page text and which past projects go into the archive | M2, M4 |

## Appendix C. Sample catalog (demo fixtures)

> Reference inspiration: [Window Clapper: Santa Claus Christmas (MakerWorld #3567365)](https://makerworld.com/pl/models/3567365-window-clapper-santa-claus-christmas#profileId-4084150).
> **Demo-only notice:** The items below serve as development, seed, and staging fixtures for M2–M18. Real commercial drops must use original designs or models with verified commercial-use rights (checked in G3).

### C.1 Scheduled / live sample drop (`drop-01-swiateczny-crash`)

Theme: **Drop #01 — Świąteczny Crash** — flat multi-color PLA decorative reliefs (0.2 mm layer height, solid black glass-crack border through full depth), offered with either an integrated 10×2 mm neodymium magnet pocket (for fridges and metal frames) or a smooth flat back (for mounting on window glass with removable tape/glue dots).

| Product (`slug`) | Dimensions (approx.) | Variant SKU | Variant label | Price (PLN) | Edition size | Max / order | Parcel / weight |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mikołaj (`mikolaj-crash`) | 122 × 122 mm | `D01-MIKOLAJ-STD-MAG` | Standard (122×122 mm) · Magnes 10×2 mm | 49.00 | 4 | 1 | A / 45 g |
| Mikołaj (`mikolaj-crash`) | 122 × 122 mm | `D01-MIKOLAJ-STD-OKNO` | Standard (122×122 mm) · Na okno (gładki tył) | 45.00 | 3 | 1 | A / 42 g |
| Mikołaj (`mikolaj-crash`) | 183 × 183 mm (150%) | `D01-MIKOLAJ-XL-OKNO` | XL 150% (183×183 mm) · Na okno (gładki tył) | 79.00 | 2 | 1 | A / 95 g |
| Renifer (`renifer-crash`) | 105 × 112 mm | `D01-RENIFER-STD-MAG` | Standard (105×112 mm) · Magnes 10×2 mm | 45.00 | 4 | 2 | A / 38 g |
| Renifer (`renifer-crash`) | 105 × 112 mm | `D01-RENIFER-STD-OKNO` | Standard (105×112 mm) · Na okno (gładki tył) | 42.00 | 3 | 2 | A / 35 g |
| Sanie (`sanie-crash`) | 122 × 98 mm | `D01-SANIE-STD-MAG` | Standard (122×98 mm) · Magnes 10×2 mm | 49.00 | 3 | 1 | A / 40 g |
| Prezent (`prezent-crash`) | 63 × 62 mm | `D01-PREZENT-CZERW` | Standard (63×62 mm) · Czerwony ze złotym · Magnes | 29.00 | 3 | 2 | A / 20 g |
| Prezent (`prezent-crash`) | 63 × 62 mm | `D01-PREZENT-NIEB` | Standard (63×62 mm) · Niebieski ze złotym · Magnes | 29.00 | 2 | 2 | A / 20 g |

Total sample drop stock: **24 pieces** across 4 products / 8 variants (`max_items_per_order = 3`). Because flat reliefs are under 15 mm thick, multi-item orders easily stay inside InPost parcel size `A`.

### C.2 Sample ended drop and archive projects (for M2 / M4)

- **Ended drop (`drop-00-jesienny-crash`):** 2 ended products (`D00-DYNIA-STD-MAG`, `D00-DUCH-STD-OKNO`) displayed in `/archiwum` with the `"Zakończono"` state and archived JSON-LD availability.
- **Archive portfolio projects (`project` schema):**
  1. `studium-swiatla-okiennego` — multi-color PLA relief tests against frosted and clear glass.
  2. `seria-lodowkowa-proto` — early 10×2 mm flush magnet-pocket tolerances and layer adhesion studies.
  3. `zestaw-zimowy-2025` — archival showcase of an earlier seasonal 4-piece flat-relief edition.

### C.3 Sample media shot list per product

1. **In-context hero photo:** piece mounted on a real window pane (daylight/evening contrast showing the black crack silhouette) or fridge door.
2. **Studio flat-lay / front macro:** sharp angled shot showing multi-color matte PLA top layers and color transitions.
3. **Back detail:** clearly showing the flush 10×2 mm magnet pocket vs. smooth window-tape surface.
4. **Scale shot:** held in hand or next to a common reference object so 63 mm vs. 122 mm vs. 183 mm proportions are immediately obvious.

*End of document.*

