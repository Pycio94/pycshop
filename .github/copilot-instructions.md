# GitHub Copilot Instructions — pycshop

Follow `SPEC.md` (architecture & requirements) and `PLAN.md` (active milestone & SDD workflow) as the single source of truth.

Key rules:

- Static-first Astro (`output: 'static'` with per-route `export const prerender = false` only for `/api/*`, `/admin/*`, `/kasa`, `/zamowienie/*`, `/lista/*`).
- Access Cloudflare bindings via `import { env } from 'cloudflare:workers'` (never `Astro.locals.runtime`).
- Only `src/lib/domain/inventory.ts` writes `variants.reserved` or `variants.sold`.
- Money is integer grosz (`*_minor`); time is UTC epoch ms; all Polish UI text lives in `src/i18n/pl.ts`.
- Strict TypeScript, Zod validation on all inputs (max 8 KB body, unknown fields rejected), parameterized Drizzle queries only.
- Animate only `transform` and `opacity` per `SPEC.md` §§2.5 & 2.12; preserve WCAG 2.1 AA and CWV budgets (`<= 70 KB` JS gzip, `<= 25 KB` CSS gzip, `CLS <= 0.02`).
- Run `pnpm check` and `pnpm test:e2e` before completing work.
