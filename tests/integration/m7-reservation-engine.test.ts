import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import payloadHashMigrationSql from '../../migrations/0002_reservation_payload_hash.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import { applyCatalogSyncToD1 } from '../../src/lib/domain/catalog-sync';
import {
  adjustVariantStock,
  checkInventoryInvariants,
  releaseExpiredHolds,
  releaseSessionHold,
  reserveStock,
} from '../../src/lib/domain/inventory';
import { runScheduled } from '../../src/worker/scheduled';

function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

describe('M7 reservation engine on real workerd + D1 (SPEC.md §3.4 Required Tests)', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const liveNow = Date.parse('2026-12-20T18:00:00Z');

  beforeAll(async () => {
    const stmts = [
      ...splitSql(initialMigrationSql),
      ...splitSql(payloadHashMigrationSql),
      ...splitSql(parcelSizeXsMigrationSql),
    ];
    await env.DB.batch(stmts.map((s) => env.DB.prepare(s)));
    await applyCatalogSyncToD1(env.DB, catalog, { nowMs: liveNow - 3_600_000 });
  });

  it('1. 100 parallel reserves on a 1-piece variant produce exactly 1 success and 99 INSUFFICIENT_STOCK', async () => {
    await env.DB.prepare(
      "UPDATE variants SET edition_size = 1, stock_adjustment = 0, sold = 0, reserved = 0 WHERE id = 'prod-mikolaj-crash:std-mag'",
    ).run();

    const outcomes = await Promise.allSettled(
      Array.from({ length: 100 }, (_, i) =>
        reserveStock(env.DB, {
          sessionHash: `race-sid-${i}`,
          ipHash: `race-ip-${i}`,
          input: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }] },
          nowMs: liveNow,
        }),
      ),
    );

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(99);
    for (const r of rejected) {
      expect((r.reason as { code?: string }).code).toBe('INSUFFICIENT_STOCK');
    }

    const row = await env.DB.prepare(
      "SELECT reserved FROM variants WHERE id = 'prod-mikolaj-crash:std-mag'",
    ).first<{ reserved: number }>();
    expect(row?.reserved).toBe(1);
    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });

  it('2. multi-item cart holds nothing when item #2 is sold out', async () => {
    await env.DB.batch([
      env.DB.prepare("UPDATE reservations SET status = 'released' WHERE status = 'active'"),
      env.DB.prepare(
        "UPDATE variants SET edition_size = 4, stock_adjustment = 0, sold = 0, reserved = 0 WHERE id = 'prod-mikolaj-crash:std-mag'",
      ),
      env.DB.prepare(
        "UPDATE variants SET edition_size = 1, stock_adjustment = 0, sold = 1, reserved = 0 WHERE id = 'prod-mikolaj-crash:std-okno'",
      ),
    ]);

    await expect(
      reserveStock(env.DB, {
        sessionHash: 'atomic-sid',
        ipHash: 'atomic-ip',
        input: {
          items: [
            { variantId: 'prod-mikolaj-crash:std-mag', qty: 1 },
            { variantId: 'prod-mikolaj-crash:std-okno', qty: 1 },
          ],
        },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });

    const firstItem = await env.DB.prepare(
      "SELECT reserved FROM variants WHERE id = 'prod-mikolaj-crash:std-mag'",
    ).first<{ reserved: number }>();
    expect(firstItem?.reserved).toBe(0);
  });

  it('3. expired holds are released by cron sweeper and next reserve; repeating is a no-op', async () => {
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE variants SET edition_size = 3, stock_adjustment = 0, sold = 0, reserved = 0 WHERE id = 'prod-mikolaj-crash:std-okno'",
      ),
      env.DB.prepare(
        "UPDATE variants SET edition_size = 2, stock_adjustment = 0, sold = 0, reserved = 0 WHERE id = 'prod-renifer-crash:std-mag'",
      ),
    ]);

    await reserveStock(env.DB, {
      sessionHash: 'exp-sid-1',
      ipHash: 'exp-ip-1',
      input: { items: [{ variantId: 'prod-renifer-crash:std-mag', qty: 2 }] },
      nowMs: liveNow,
    });

    // Cron sweep after hold expiry (10 min + 1s)
    const swept = await runScheduled(
      { cron: '* * * * *', scheduledTime: liveNow + 10 * 60_000 + 1000 },
      env as unknown as Cloudflare.Env,
    );
    expect(swept.expiredHolds).toBe(1);

    const repeat = await releaseExpiredHolds(env.DB, liveNow + 11 * 60_000);
    expect(repeat.expiredCount).toBe(0);

    // Reserve again, let expire, release via next reserve call
    await reserveStock(env.DB, {
      sessionHash: 'exp-sid-2',
      ipHash: 'exp-ip-2',
      input: { items: [{ variantId: 'prod-renifer-crash:std-mag', qty: 2 }] },
      nowMs: liveNow + 12 * 60_000,
    });
    const nextRes = await reserveStock(env.DB, {
      sessionHash: 'exp-sid-3',
      ipHash: 'exp-ip-3',
      input: { items: [{ variantId: 'prod-renifer-crash:std-mag', qty: 2 }] },
      nowMs: liveNow + 25 * 60_000,
    });
    expect(nextRes.reservation.status).toBe('active');
    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });

  it('4. same Idempotency-Key returns same hold; mismatched payload rejects cleanly', async () => {
    const first = await reserveStock(env.DB, {
      sessionHash: 'idem-sid',
      ipHash: 'idem-ip',
      idempotencyKey: 'idem-key-123',
      input: { items: [{ variantId: 'prod-sanie-crash:std-mag', qty: 1 }] },
      nowMs: liveNow + 30 * 60_000,
    });

    const replay = await reserveStock(env.DB, {
      sessionHash: 'idem-sid',
      ipHash: 'idem-ip',
      idempotencyKey: 'idem-key-123',
      input: { items: [{ variantId: 'prod-sanie-crash:std-mag', qty: 1 }] },
      nowMs: liveNow + 30 * 60_000 + 5000,
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.reservation.id).toBe(first.reservation.id);

    await expect(
      reserveStock(env.DB, {
        sessionHash: 'idem-sid',
        ipHash: 'idem-ip',
        idempotencyKey: 'idem-key-123',
        input: { items: [{ variantId: 'prod-prezent-crash:czerw', qty: 1 }] },
        nowMs: liveNow + 30 * 60_000 + 5000,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('5. randomized property-based sequence (60 ops) never violates I1–I4', async () => {
    // Reset test pool cleanly
    await env.DB.batch([
      env.DB.prepare('DELETE FROM reservation_items'),
      env.DB.prepare('DELETE FROM reservations'),
      env.DB.prepare(
        'UPDATE variants SET edition_size = 4, stock_adjustment = 0, sold = 0, reserved = 0 WHERE is_active = 1',
      ),
    ]);

    const activeIds = [
      'prod-mikolaj-crash:std-mag',
      'prod-renifer-crash:std-mag',
      'prod-sanie-crash:std-mag',
      'prod-prezent-crash:czerw',
    ];
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x1_0000_0000;
    };

    let clock = liveNow;
    for (let step = 0; step < 60; step++) {
      clock += Math.floor(rand() * 180_000);
      const op = rand();
      const sid = `prop-sid-${Math.floor(rand() * 8)}`;
      const ip = `prop-ip-${Math.floor(rand() * 6)}`;
      const vid = activeIds[Math.floor(rand() * activeIds.length)];

      if (op < 0.6) {
        try {
          await reserveStock(env.DB, {
            sessionHash: sid,
            ipHash: ip,
            input: { items: [{ variantId: vid, qty: 1 }] },
            nowMs: clock,
          });
        } catch {
          // Expected business rejections (INSUFFICIENT_STOCK, etc.)
        }
      } else if (op < 0.8) {
        await releaseSessionHold(env.DB, sid, clock);
      } else if (op < 0.92) {
        await releaseExpiredHolds(env.DB, clock);
      } else {
        try {
          await adjustVariantStock(env.DB, {
            variantId: vid,
            delta: rand() > 0.5 ? 1 : -1,
            reason: 'prop-test',
            actor: 'test',
            nowMs: clock,
          });
        } catch {
          // Expected CHECK rejections
        }
      }

      const inv = await checkInventoryInvariants(env.DB);
      expect(inv, `Invariant failed at step ${step}`).toEqual({ ok: true, violations: [] });
    }
  });

  it('6. price drift returns PRICE_CHANGED with server prices & 7. stock_adjustment below sold+reserved is rejected', async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM reservation_items'),
      env.DB.prepare('DELETE FROM reservations'),
      env.DB.prepare(
        "UPDATE variants SET edition_size = 2, stock_adjustment = 0, sold = 1, reserved = 0 WHERE id = 'prod-mikolaj-crash:std-mag'",
      ),
    ]);

    await expect(
      reserveStock(env.DB, {
        sessionHash: 'price-sid',
        ipHash: 'price-ip',
        input: {
          items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }],
          expectedTotalMinor: 100,
        },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'PRICE_CHANGED' });

    // Hold remaining 1 piece -> sold=1 + reserved=1 = 2; delta -1 would drop total to 1 < 2
    await reserveStock(env.DB, {
      sessionHash: 'adj-sid',
      ipHash: 'adj-ip',
      input: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }] },
      nowMs: liveNow,
    });

    await expect(
      adjustVariantStock(env.DB, {
        variantId: 'prod-mikolaj-crash:std-mag',
        delta: -1,
        reason: 'must fail CHECK',
        actor: 'admin',
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 409 });
  });
});
