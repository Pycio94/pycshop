# AGENTS.md — pycshop AI Coding Rules

Source of truth: `SPEC.md` and `PLAN.md`. Work strictly one milestone at a time.

## Mandatory Rules (`SPEC.md` §6.7)

1. Read the relevant `SPEC.md` section before touching inventory, API, security, or motion code.
2. Never trust the client for price, stock, shipping cost, or time. The server clock (UTC ms) and server DB are authoritative.
3. Only `src/lib/domain/inventory.ts` may mutate `variants.reserved` or `variants.sold`.
4. Money is integer grosz (`*_minor`, `PLN`). Format only in the UI with `Intl.NumberFormat('pl-PL')`.
5. All Polish UI copy lives in `src/i18n/pl.ts`.
6. Add only the animations listed in `SPEC.md` §2.5 & §2.12. Animate only `transform` and `opacity`. Honor `prefers-reduced-motion: reduce`. Never animate the LCP element. No sparkles, parallax, or scrubbed scroll effects.
7. No new dependency without a one-line justification (size, license, maintenance). Prefer platform APIs.
8. Every change in `src/lib/domain/` ships with unit/integration tests.
9. Secrets never in code and never prefixed with `PUBLIC_`. Read server env through `src/lib/security/env.ts`.
10. Do not guess volatile external facts (`[V#]`). Verify against official docs and update `SPEC.md`.
11. Small pull requests, Conventional Commits, `pnpm check` green before finishing.
12. Update `SPEC.md` and `PLAN.md` when a decision or milestone status changes.
