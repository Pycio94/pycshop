import { spawn } from 'node:child_process';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { findLocalD1SqliteFile } from './export-d1.ts';

const DEFAULT_PORT = 4331;
const DEFAULT_VUS = 100;
const TURNSTILE_TEST_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

const INVARIANT_QUERIES = [
  {
    name: 'I1',
    sql: 'SELECT id, sku FROM variants WHERE sold < 0 OR reserved < 0 OR edition_size + stock_adjustment < 0',
  },
  {
    name: 'I2',
    sql: 'SELECT id, sku FROM variants WHERE sold + reserved > edition_size + stock_adjustment',
  },
  {
    name: 'I3',
    sql: `SELECT v.id, v.sku, v.reserved,
            COALESCE((
              SELECT SUM(ri.qty)
              FROM reservation_items ri
              JOIN reservations r ON r.id = ri.reservation_id
              WHERE ri.variant_id = v.id AND r.status = 'active'
            ), 0) AS active_sum
          FROM variants v
          WHERE v.reserved != COALESCE((
            SELECT SUM(ri.qty)
            FROM reservation_items ri
            JOIN reservations r ON r.id = ri.reservation_id
            WHERE ri.variant_id = v.id AND r.status = 'active'
          ), 0)`,
  },
  {
    name: 'I4',
    sql: `SELECT v.id, v.sku, v.sold,
            COALESCE((
              SELECT SUM(oi.qty)
              FROM order_items oi
              JOIN orders o ON o.id = oi.order_id
              WHERE oi.variant_id = v.id
                AND o.status IN ('paid', 'packed', 'shipped', 'delivered', 'refund_required')
            ), 0) AS sold_sum
          FROM variants v
          WHERE v.sold != COALESCE((
            SELECT SUM(oi.qty)
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id
            WHERE oi.variant_id = v.id
              AND o.status IN ('paid', 'packed', 'shipped', 'delivered', 'refund_required')
          ), 0)`,
  },
];

interface EndpointMetric {
  endpoint: string;
  count: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : undefined;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 10) / 10;
}

function extractCookiePair(response: Response): string | undefined {
  const raw = response.headers.get('set-cookie');
  if (!raw) return undefined;
  return raw.split(';')[0]?.trim() || undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function prepareLocalLiveDrop(sqlitePath: string): {
  variantIds: string[];
  expectedEditionTotal: number;
} {
  const nowMs = Date.now();
  const db = new DatabaseSync(sqlitePath);
  try {
    db.exec(`
      DELETE FROM payment_events;
      DELETE FROM payments;
      DELETE FROM order_items;
      DELETE FROM orders;
      DELETE FROM reservation_items;
      DELETE FROM reservations;
      DELETE FROM email_outbox;
      UPDATE variants SET sold = 0, reserved = 0, stock_adjustment = 0;
      UPDATE counters SET value = 0 WHERE name = 'order_number';
    `);

    db.prepare(
      `UPDATE drops
       SET opens_at = ?, closes_at = ?, sales_enabled = 1, closed_early_at = NULL
       WHERE id = 'drop-01-swiateczny-crash'`,
    ).run(nowMs - 60_000, nowMs + 3_600_000);

    const rows = db
      .prepare(
        `SELECT v.id, v.edition_size
         FROM variants v
         JOIN products p ON p.id = v.product_id
         WHERE p.drop_id = 'drop-01-swiateczny-crash' AND v.is_active = 1
         ORDER BY v.id ASC`,
      )
      .all() as Array<{ id: string; edition_size: number }>;

    if (rows.length === 0) {
      throw new Error('No active variants found for drop-01-swiateczny-crash. Run pnpm db:seed.');
    }

    return {
      variantIds: rows.map((r) => r.id),
      expectedEditionTotal: rows.reduce((sum, r) => sum + Number(r.edition_size), 0),
    };
  } finally {
    db.close();
  }
}

async function waitForHealth(baseUrl: string, timeoutMs = 30_000): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await sleep(300);
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms.`);
}

async function stopChild(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    await sleep(400);
    return;
  }
  child.kill('SIGTERM');
  await sleep(300);
}

async function main() {
  const externalUrl = parseArg('--url')?.replace(/\/+$/, '');
  const vus = Number(parseArg('--vus') ?? DEFAULT_VUS);
  if (!Number.isInteger(vus) || vus < 1 || vus > 500) {
    throw new Error('--vus must be an integer between 1 and 500.');
  }

  const baseUrl = externalUrl ?? `http://127.0.0.1:${DEFAULT_PORT}`;
  let previewProc: ReturnType<typeof spawn> | undefined;
  let sqlitePath: string | undefined;
  let variantIds: string[] = [];
  let expectedEditionTotal = 0;

  try {
    if (!externalUrl) {
      sqlitePath = findLocalD1SqliteFile();
      const prepared = prepareLocalLiveDrop(sqlitePath);
      variantIds = prepared.variantIds;
      expectedEditionTotal = prepared.expectedEditionTotal;

      const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
      previewProc = spawn(
        pnpmCmd,
        ['preview', '--host', '127.0.0.1', '--port', String(DEFAULT_PORT)],
        {
          stdio: 'ignore',
          shell: process.platform === 'win32',
        },
      );
      await waitForHealth(baseUrl);
    } else {
      const stockRes = await fetch(`${baseUrl}/api/v1/stock`);
      if (!stockRes.ok) {
        throw new Error(`Could not fetch ${baseUrl}/api/v1/stock (HTTP ${stockRes.status}).`);
      }
      const stockBody = (await stockRes.json()) as { variants?: Record<string, unknown> };
      variantIds = Object.keys(stockBody.variants ?? {});
      if (variantIds.length === 0) {
        throw new Error(`No live variants available at ${baseUrl}/api/v1/stock.`);
      }
    }

    const timings: Record<string, number[]> = {
      home: [],
      drop: [],
      stock: [],
      reserve: [],
      checkout: [],
    };
    let totalRequests = 0;
    let dynamicRequests = 0;
    let holdsWon = 0;
    let holdsSoldOut409 = 0;
    let ordersCompleted = 0;
    let unexpectedErrors = 0;
    const errorSamples: string[] = [];

    const recordError = (label: string) => {
      unexpectedErrors += 1;
      if (errorSamples.length < 10) errorSamples.push(label);
    };

    const startedAt = performance.now();
    await Promise.all(
      Array.from({ length: vus }, async (_, idx) => {
        // Slight realistic burst jitter (0..150 ms) across the opening wave.
        await sleep(Math.floor((idx * 17) % 150));

        const vu = idx + 1;
        const ip = `203.0.113.${(vu % 250) + 1}`;
        const headersBase: Record<string, string> = {
          'CF-Connecting-IP': ip,
          Origin: baseUrl,
          'Sec-Fetch-Site': 'same-origin',
        };

        // Step A: GET /
        let t0 = performance.now();
        const homeRes = await fetch(`${baseUrl}/`, { headers: headersBase });
        timings.home.push(performance.now() - t0);
        totalRequests += 1;
        await homeRes.arrayBuffer();
        if (!homeRes.ok) {
          recordError(`home:${homeRes.status}`);
          return;
        }

        // Step B: 2 rounds of GET /api/v1/drop + GET /api/v1/stock
        for (let round = 0; round < 2; round++) {
          t0 = performance.now();
          const dropRes = await fetch(`${baseUrl}/api/v1/drop`, {
            headers: { ...headersBase, Accept: 'application/json' },
          });
          timings.drop.push(performance.now() - t0);
          totalRequests += 1;
          dynamicRequests += 1;
          await dropRes.arrayBuffer();
          if (!dropRes.ok) {
            recordError(`drop:${dropRes.status}`);
            return;
          }

          t0 = performance.now();
          const stockRes = await fetch(`${baseUrl}/api/v1/stock`, {
            headers: { ...headersBase, Accept: 'application/json' },
          });
          timings.stock.push(performance.now() - t0);
          totalRequests += 1;
          dynamicRequests += 1;
          await stockRes.arrayBuffer();
          if (!stockRes.ok) {
            recordError(`stock:${stockRes.status}`);
            return;
          }
        }

        // Step C: POST /api/v1/reservations (round-robin across active variants)
        const variantId = variantIds[idx % variantIds.length];
        t0 = performance.now();
        const reserveRes = await fetch(`${baseUrl}/api/v1/reservations`, {
          method: 'POST',
          headers: {
            ...headersBase,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Idempotency-Key': `load-vu-${vu}`,
          },
          body: JSON.stringify({
            items: [{ variantId, qty: 1 }],
            turnstileToken: TURNSTILE_TEST_TOKEN,
          }),
        });
        timings.reserve.push(performance.now() - t0);
        totalRequests += 1;
        dynamicRequests += 1;
        const reserveText = await reserveRes.text();

        if (reserveRes.status === 201 || reserveRes.status === 200) {
          holdsWon += 1;
        } else if (reserveRes.status === 409) {
          holdsSoldOut409 += 1;
          return;
        } else {
          recordError(`reserve:${reserveRes.status}:${reserveText.slice(0, 80)}`);
          return;
        }

        const cookie = extractCookiePair(reserveRes);
        if (!cookie) {
          recordError('reserve:missing-cookie');
          return;
        }

        // Step D: POST /api/v1/checkout
        t0 = performance.now();
        const checkoutRes = await fetch(`${baseUrl}/api/v1/checkout`, {
          method: 'POST',
          headers: {
            ...headersBase,
            Cookie: cookie,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            fullName: `Buyer ${vu}`,
            email: `buyer${vu}@example.pl`,
            phone: '501234567',
            acceptedTerms: true,
            shippingMethod: 'inpost_locker',
            shippingData: { lockerCode: 'WAW01A' },
          }),
        });
        timings.checkout.push(performance.now() - t0);
        totalRequests += 1;
        dynamicRequests += 1;
        const checkoutText = await checkoutRes.text();
        if (checkoutRes.ok) {
          ordersCompleted += 1;
        } else {
          recordError(`checkout:${checkoutRes.status}:${checkoutText.slice(0, 80)}`);
        }
      }),
    );

    const wallMs = Math.round(performance.now() - startedAt);
    const metrics: EndpointMetric[] = Object.entries(timings).map(([endpoint, vals]) => ({
      endpoint,
      count: vals.length,
      p50Ms: percentile(vals, 50),
      p95Ms: percentile(vals, 95),
      p99Ms: percentile(vals, 99),
      maxMs: vals.length > 0 ? Math.round(Math.max(...vals) * 10) / 10 : 0,
    }));

    const errorRatePct =
      totalRequests > 0 ? Math.round((unexpectedErrors / totalRequests) * 10_000) / 100 : 0;

    // Free-tier extrapolation for a 15-minute hot drop window with `vus` concurrent buyers
    // polling /api/v1/drop + /api/v1/stock every 15s (60 poll cycles * 2 endpoints * vus).
    const extrapolatedDropDynamicRequests = dynamicRequests + vus * 60 * 2;
    const workersDailyCap = 100_000;
    const extrapolatedD1Reads = extrapolatedDropDynamicRequests * 19; // ~19 rows/snapshot (M6)
    const extrapolatedD1Writes = holdsWon * 6 + ordersCompleted * 10;

    let invariantsOk = true;
    const invariantViolations: string[] = [];
    let totalSold = ordersCompleted;
    let totalReserved = 0;

    if (sqlitePath) {
      const db = new DatabaseSync(sqlitePath, { readOnly: true });
      try {
        const totals = db
          .prepare(
            `SELECT COALESCE(SUM(v.sold), 0) AS sold, COALESCE(SUM(v.reserved), 0) AS reserved
             FROM variants v
             JOIN products p ON p.id = v.product_id
             WHERE p.drop_id = 'drop-01-swiateczny-crash' AND v.is_active = 1`,
          )
          .get() as { sold: number; reserved: number };
        totalSold = Number(totals.sold);
        totalReserved = Number(totals.reserved);

        for (const check of INVARIANT_QUERIES) {
          const rows = db.prepare(check.sql).all();
          if (rows.length > 0) {
            invariantViolations.push(`${check.name}: ${JSON.stringify(rows)}`);
          }
        }
        if (totalSold !== expectedEditionTotal) {
          invariantViolations.push(`Expected totalSold=${expectedEditionTotal}, got ${totalSold}`);
        }
        if (totalReserved !== 0) {
          invariantViolations.push(`Expected totalReserved=0, got ${totalReserved}`);
        }
        invariantsOk = invariantViolations.length === 0;
      } finally {
        db.close();
      }
    }

    const report = {
      ok: unexpectedErrors === 0 && errorRatePct < 1 && invariantsOk,
      baseUrl,
      vus,
      wallMs,
      totalRequests,
      dynamicRequests,
      holdsWon,
      holdsSoldOut409,
      ordersCompleted,
      unexpectedErrors,
      errorRatePct,
      errorSamples,
      expectedEditionTotal: sqlitePath ? expectedEditionTotal : null,
      totalSold,
      totalReserved,
      invariantsOk,
      invariantViolations,
      metrics,
      freeTierExtrapolation: {
        dropWindow15mDynamicRequests: extrapolatedDropDynamicRequests,
        workersDailyCap,
        workersPctOfFreeCap:
          Math.round((extrapolatedDropDynamicRequests / workersDailyCap) * 1000) / 10,
        estimatedD1RowsRead: extrapolatedD1Reads,
        d1ReadDailyCap: 5_000_000,
        estimatedD1RowsWritten: extrapolatedD1Writes,
        d1WriteDailyCap: 100_000,
        fitsFreeTier:
          extrapolatedDropDynamicRequests < workersDailyCap &&
          extrapolatedD1Reads < 5_000_000 &&
          extrapolatedD1Writes < 100_000,
      },
    };

    console.log(JSON.stringify(report, null, 2));

    if (!report.ok) {
      process.exitCode = 1;
    }
  } finally {
    if (previewProc) {
      await stopChild(previewProc);
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
