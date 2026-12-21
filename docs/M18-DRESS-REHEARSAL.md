# M18 Load Test Results & Staging Dress-Rehearsal Playbook

## 1. Recorded 100-VU Lab Load Test (`pnpm test:load`, `2026-12-21`)

Executed against the built `workerd` + local D1 bundle (`24` active units across `8` variants of `drop-01-swiateczny-crash`, `100` concurrent buyers racing simultaneously):

| Metric                                        | Measured Result                    | Target                     | Status |
| --------------------------------------------- | ---------------------------------- | -------------------------- | ------ |
| Virtual users (concurrent buyers)             | `100`                              | `100`                      | PASS   |
| Total wall time (all 624 reqs)                | `1,619 ms`                         | —                          | PASS   |
| Holds won / sold-out `409`                    | `24` / `76`                        | Exact `24` / `76`          | PASS   |
| Orders completed                              | `24`                               | Exact `24`                 | PASS   |
| Final `totalSold` / `totalReserved`           | `24` / `0`                         | `24` / `0` (zero oversell) | PASS   |
| Unexpected error rate                         | **`0%` (`0 / 624`)**               | `< 1%`                     | PASS   |
| Inventory invariants `I1`–`I4`                | **OK (`0` violations)**            | `0` violations             | PASS   |
| `GET /` latency (p50 / p95 / p99)             | `85.5` / **`130.1`** / `130.2 ms`  | p95 `< 500 ms`             | PASS   |
| `GET /api/v1/drop` (p50 / p95 / p99)          | `178.5` / **`211.0`** / `216.0 ms` | p95 `< 250 ms`             | PASS   |
| `GET /api/v1/stock` (p50 / p95 / p99)         | `192.5` / **`347.2`** / `348.1 ms` | p95 `< 400 ms`             | PASS   |
| `POST /api/v1/reservations` (p50 / p95 / p99) | `378.6` / **`407.3`** / `408.6 ms` | p95 `< 500 ms`             | PASS   |
| `POST /api/v1/checkout` (p50 / p95 / p99)     | `379.4` / **`412.3`** / `412.4 ms` | p95 `< 800 ms`             | PASS   |

### Free-Tier Extrapolation (15-Minute Hot Drop Window, 100 Concurrent Polling Buyers)

| Resource                         | Extrapolated Usage | Daily Free Cap | Utilization |
| -------------------------------- | ------------------ | -------------- | ----------- |
| Dynamic Worker requests          | `12,524`           | `100,000`      | **`12.5%`** |
| D1 rows read (~19 rows/snapshot) | `237,956`          | `5,000,000`    | **`4.8%`**  |
| D1 rows written                  | `384`              | `100,000`      | **`0.4%`**  |

**Conclusion:** Fits comfortably inside Cloudflare Free Tier (`fitsFreeTier: true`). Upgrade trigger: consider Workers Paid (`$5/mo`) if launch waitlist or expected concurrent opening traffic exceeds ~`400–500` simultaneous buyers.

### Running With Grafana k6 Against Staging

```bash
k6 run -e BASE_URL=https://pycshop-staging.krepiec15.workers.dev -e VUS=100 tests/load/drop-rehearsal.k6.js
```

> Note: Turnstile test keys are accepted only on staging/local; never run k6 directly against production.

---

## 2. Human Dress-Rehearsal Checklist (5–10 Testers on Staging)

Follow [`RUNBOOK.md`](../RUNBOOK.md) Section 7 end-to-end before promoting to production (`M19`):

- [ ] **T - 1h:** Publish a rehearsal drop in Sanity Studio (`opens_at` = +15 min, `6–10` total pieces across `2–3` variants so stock sells out under contention). Verify green staging deploy and countdown on `/`.
- [ ] **Share tester instructions:** Send staging URL + Stripe Sandbox test card (`4242 4242 4242 4242`, any future expiry, any 3-digit CVC) + BLIK test flow instructions. Ask testers to pick real InPost Paczkomats via the `/kasa` map picker.
- [ ] **T zero (opening):** Watch `/admin` on a phone alongside Sentry & UptimeRobot. Confirm `upcoming` flips to `live` automatically with zero manual deploy.
- [ ] **Mid-drop ops drill:** Briefly click **Wstrzymaj sprzedaż** in `/admin/stock`, verify a tester sees paused notice, then click **Wznów sprzedaż**.
- [ ] **Fulfilment drill:** Mark one order **Spakowane** → **Nadane** with a dummy tracking number, verify InPost tracking link on `/zamowienie/[token]`, cancel one order with **restock**, and trigger one Stripe Sandbox refund.
- [ ] **Post-rehearsal invariant check:** Run:
  ```bash
  pnpm check:invariants -- --remote --mode staging
  ```
  Confirm `Invariants I1–I4 OK (remote staging)`.
- [ ] **T + 1d notes:** Record anything confusing, slow, or worth tweaking below before `M19`.
