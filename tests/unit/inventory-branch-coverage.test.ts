import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import { buildCatalogSyncStatements, planCatalogSync } from '../../src/lib/domain/catalog-sync';
import {
  adjustVariantStock,
  cancelPaidOrderWithStock,
  checkInventoryInvariants,
  convertHoldToPaidOrder,
  extendReservationHoldOnce,
  generateUlid,
  getCurrentReservation,
  reacquireStockForLatePayment,
  releaseExpiredHolds,
  releaseSessionHold,
  reserveStock,
} from '../../src/lib/domain/inventory';

function createSqliteD1Shim() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  for (const file of [
    '0001_initial.sql',
    '0002_reservation_payload_hash.sql',
    '0004_parcel_size_xs.sql',
  ]) {
    const raw = fs.readFileSync(path.resolve('migrations', file), 'utf8');
    const stmts = raw
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('--'))
      .join('\n')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of stmts) sqlite.exec(stmt);
  }

  function makePrepared(sql: string, bound: unknown[] = []) {
    return {
      sql,
      bound,
      bind(...params: unknown[]) {
        return makePrepared(sql, params);
      },
      async first<T>() {
        const row = sqlite.prepare(sql).get(...(bound as SQLInputValue[]));
        return (row ?? null) as T | null;
      },
      async all<T>() {
        const results = sqlite.prepare(sql).all(...(bound as SQLInputValue[])) as T[];
        return { results, success: true, meta: { changes: 0 } };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...(bound as SQLInputValue[]));
        return { results: [], success: true, meta: { changes: Number(info.changes) } };
      },
    };
  }

  const db = {
    prepare: (sql: string) => makePrepared(sql),
    async batch(statements: Array<ReturnType<typeof makePrepared>>) {
      const results: Array<{ results: unknown[]; success: boolean; meta: { changes: number } }> =
        [];
      sqlite.exec('BEGIN;');
      try {
        for (const stmt of statements) {
          const isSelect = /^\s*SELECT/i.test(stmt.sql);
          if (isSelect) {
            const rows = sqlite.prepare(stmt.sql).all(...(stmt.bound as SQLInputValue[]));
            results.push({ results: rows, success: true, meta: { changes: 0 } });
          } else {
            const info = sqlite.prepare(stmt.sql).run(...(stmt.bound as SQLInputValue[]));
            results.push({ results: [], success: true, meta: { changes: Number(info.changes) } });
          }
        }
        sqlite.exec('COMMIT;');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK;');
        throw err;
      }
    },
  } as unknown as D1Database;

  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const plan = planCatalogSync({
    catalog,
    existingDrops: [],
    existingProducts: [],
    existingVariants: [],
    nowMs: Date.parse('2026-12-20T16:00:00Z'),
  });
  for (const stmt of buildCatalogSyncStatements(plan, {
    nowMs: Date.parse('2026-12-20T16:00:00Z'),
    actor: 'test',
  })) {
    sqlite.prepare(stmt.sql).run(...(stmt.params as SQLInputValue[]));
  }

  return { db, sqlite };
}

describe('inventory.ts branch coverage (node:sqlite shim)', () => {
  const liveNow = Date.parse('2026-12-20T18:00:00Z');

  it('generates sortable 26-char ULIDs', () => {
    const a = generateUlid(liveNow);
    const b = generateUlid(liveNow + 1000);
    expect(a).toHaveLength(26);
    expect(b > a).toBe(true);
  });

  it('covers validation, drop-not-live, caps, price drift, idempotency, release, expiry, and adjustments', async () => {
    const { db, sqlite } = createSqliteD1Shim();

    // Invalid body / duplicate variants
    await expect(
      reserveStock(db, { sessionHash: 's', ipHash: 'ip', input: { items: [] }, nowMs: liveNow }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    await expect(
      reserveStock(db, {
        sessionHash: 's',
        ipHash: 'ip',
        input: {
          items: [
            { variantId: 'prod-mikolaj-crash:std-mag', qty: 1 },
            { variantId: 'prod-mikolaj-crash:std-mag', qty: 1 },
          ],
        },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // Upcoming (not live)
    await expect(
      reserveStock(db, {
        sessionHash: 's',
        ipHash: 'ip',
        input: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }] },
        nowMs: Date.parse('2026-12-20T16:00:00Z'),
      }),
    ).rejects.toMatchObject({ code: 'DROP_NOT_LIVE' });

    // Unknown / inactive variant & max_per_order & max_items_per_order
    await expect(
      reserveStock(db, {
        sessionHash: 's',
        ipHash: 'ip',
        input: { items: [{ variantId: 'missing', qty: 1 }] },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    await expect(
      reserveStock(db, {
        sessionHash: 's',
        ipHash: 'ip',
        input: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 2 }] },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    await expect(
      reserveStock(db, {
        sessionHash: 's',
        ipHash: 'ip',
        input: {
          items: [
            { variantId: 'prod-mikolaj-crash:std-mag', qty: 1 },
            { variantId: 'prod-renifer-crash:std-mag', qty: 2 },
            { variantId: 'prod-sanie-crash:std-mag', qty: 1 },
          ],
        },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // Price drift
    await expect(
      reserveStock(db, {
        sessionHash: 's1',
        ipHash: 'ip1',
        input: {
          items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }],
          expectedTotalMinor: 1000,
        },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'PRICE_CHANGED' });

    // Happy path + idempotent replay + mismatched payload
    const first = await reserveStock(db, {
      sessionHash: 's1',
      ipHash: 'ip1',
      idempotencyKey: 'key-1',
      input: {
        items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }],
        expectedTotalMinor: 4900,
      },
      nowMs: liveNow,
    });
    expect(first.idempotentReplay).toBe(false);

    const replay = await reserveStock(db, {
      sessionHash: 's1',
      ipHash: 'ip1',
      idempotencyKey: 'key-1',
      input: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }] },
      nowMs: liveNow + 1000,
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.reservation.id).toBe(first.reservation.id);

    await expect(
      reserveStock(db, {
        sessionHash: 's1',
        ipHash: 'ip1',
        idempotencyKey: 'key-1',
        input: { items: [{ variantId: 'prod-mikolaj-crash:std-okno', qty: 1 }] },
        nowMs: liveNow + 1000,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // getCurrentReservation & releaseSessionHold
    expect((await getCurrentReservation(db, 's1', liveNow + 1000))?.id).toBe(first.reservation.id);
    expect(await getCurrentReservation(db, 'missing', liveNow)).toBeNull();
    expect((await releaseSessionHold(db, 's1', liveNow + 1000)).released).toBe(true);
    expect((await releaseSessionHold(db, 's1', liveNow + 1000)).released).toBe(false);

    // Expired hold sweep
    await reserveStock(db, {
      sessionHash: 's2',
      ipHash: 'ip2',
      input: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }] },
      nowMs: liveNow,
    });
    const swept = await releaseExpiredHolds(db, liveNow + 11 * 60_000);
    expect(swept.expiredCount).toBe(1);
    expect((await releaseExpiredHolds(db, liveNow + 12 * 60_000)).expiredCount).toBe(0);

    // CHECK failure -> INSUFFICIENT_STOCK
    sqlite.exec("UPDATE variants SET edition_size = 1 WHERE id = 'prod-mikolaj-crash:std-mag'");
    await reserveStock(db, {
      sessionHash: 's3',
      ipHash: 'ip3',
      input: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }] },
      nowMs: liveNow,
    });
    await expect(
      reserveStock(db, {
        sessionHash: 's4',
        ipHash: 'ip4',
        input: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }] },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });

    // IP active-hold cap (10 other active holds)
    for (let i = 0; i < 10; i++) {
      sqlite
        .prepare(
          "INSERT INTO reservations (id, session_hash, ip_hash, status, created_at, expires_at) VALUES (?, ?, ?, 'active', ?, ?)",
        )
        .run(`cap-${i}`, `cap-sid-${i}`, 'ip-capped', liveNow, liveNow + 600_000);
    }
    await expect(
      reserveStock(db, {
        sessionHash: 'cap-sid-new',
        ipHash: 'ip-capped',
        input: { items: [{ variantId: 'prod-renifer-crash:std-mag', qty: 1 }] },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });

    // Admin stock adjustments
    await expect(
      adjustVariantStock(db, {
        variantId: 'prod-mikolaj-crash:std-mag',
        delta: 0,
        reason: 'nope',
        actor: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      adjustVariantStock(db, {
        variantId: 'prod-mikolaj-crash:std-mag',
        delta: 1,
        reason: '   ',
        actor: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      adjustVariantStock(db, {
        variantId: 'no-such',
        delta: 1,
        reason: 'ok',
        actor: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      adjustVariantStock(db, {
        variantId: 'prod-mikolaj-crash:std-mag',
        delta: -1,
        reason: 'too low',
        actor: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const adj = await adjustVariantStock(db, {
      variantId: 'prod-mikolaj-crash:std-mag',
      delta: 2,
      reason: 'extra printed',
      actor: 'admin',
      nowMs: liveNow,
    });
    expect(adj.stockAdjustment).toBe(2);

    expect(await checkInventoryInvariants(db)).toEqual({ ok: true, violations: [] });
    sqlite.close();
  });

  it('detects injected invariant mismatches cleanly (I3/I4)', async () => {
    const { db, sqlite } = createSqliteD1Shim();
    sqlite.exec("UPDATE variants SET reserved = 2 WHERE id = 'prod-mikolaj-crash:std-mag'");
    const report = await checkInventoryInvariants(db);
    expect(report.ok).toBe(false);
    expect(report.violations.some((v) => v.includes('I3'))).toBe(true);
    sqlite.close();
  });

  it('covers concurrent UNIQUE replay, deactivation race (changes=0), generic DB errors, and I1/I2/I4 violations', async () => {
    const { db, sqlite } = createSqliteD1Shim();

    // Multi-item sorted payload hash branch
    const multi = await reserveStock(db, {
      sessionHash: 'multi-s',
      ipHash: 'multi-ip',
      idempotencyKey: '  multi-key  ',
      input: {
        items: [
          { variantId: 'prod-renifer-crash:std-mag', qty: 1 },
          { variantId: 'prod-mikolaj-crash:std-mag', qty: 1 },
        ],
      },
      nowMs: liveNow,
    });
    expect(multi.reservation.items).toHaveLength(2);

    // Concurrent deactivation race: batch reports meta.changes = 0 for variant UPDATE
    const zeroChangeDb = {
      prepare: db.prepare.bind(db),
      async batch(stmts: D1PreparedStatement[]) {
        const res = await db.batch(stmts);
        if (res.length >= 7) {
          return res.map((r, i) =>
            i === res.length - 1 ? { ...r, meta: { ...r.meta, changes: 0 } } : r,
          );
        }
        return res;
      },
    } as unknown as D1Database;
    await expect(
      reserveStock(zeroChangeDb, {
        sessionHash: 'race-0',
        ipHash: 'race-0-ip',
        input: { items: [{ variantId: 'prod-sanie-crash:std-mag', qty: 1 }] },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });

    // Concurrent UNIQUE constraint replay (first lookup misses, race throws UNIQUE, second lookup replays)
    let firstLookupSeen = false;
    const uniqueRaceDb = {
      prepare(sql: string) {
        const stmt = db.prepare(sql);
        if (sql.includes('WHERE session_hash = ? AND idempotency_key = ?')) {
          return {
            ...stmt,
            bind(...params: unknown[]) {
              const bound = stmt.bind(...params);
              return {
                ...bound,
                async first() {
                  if (!firstLookupSeen) {
                    firstLookupSeen = true;
                    return null;
                  }
                  return bound.first();
                },
              };
            },
          };
        }
        return stmt;
      },
      async batch(stmts: D1PreparedStatement[]) {
        if (stmts.length > 3) {
          throw new Error(
            'UNIQUE constraint failed: reservations.session_hash, reservations.idempotency_key',
          );
        }
        return db.batch(stmts);
      },
    } as unknown as D1Database;
    const uniqueReplay = await reserveStock(uniqueRaceDb, {
      sessionHash: 'multi-s',
      ipHash: 'multi-ip',
      idempotencyKey: 'multi-key',
      input: {
        items: [
          { variantId: 'prod-mikolaj-crash:std-mag', qty: 1 },
          { variantId: 'prod-renifer-crash:std-mag', qty: 1 },
        ],
      },
      nowMs: liveNow,
    });
    expect(uniqueReplay.idempotentReplay).toBe(true);

    // Generic unexpected error rethrown cleanly
    const throwingDb = {
      prepare: db.prepare.bind(db),
      async batch(stmts: D1PreparedStatement[]) {
        if (stmts.length > 3) throw new Error('disk I/O error');
        return db.batch(stmts);
      },
    } as unknown as D1Database;
    await expect(
      reserveStock(throwingDb, {
        sessionHash: 'io-s',
        ipHash: 'io-ip',
        input: { items: [{ variantId: 'prod-sanie-crash:std-mag', qty: 1 }] },
        nowMs: liveNow,
      }),
    ).rejects.toThrow('disk I/O error');

    // Non-CHECK UNIQUE fallback rethrows when no matching row exists
    const uniqueMissDb = {
      prepare: db.prepare.bind(db),
      async batch(stmts: D1PreparedStatement[]) {
        if (stmts.length > 3) throw new Error('UNIQUE constraint failed: reservations.id');
        return db.batch(stmts);
      },
    } as unknown as D1Database;
    await expect(
      reserveStock(uniqueMissDb, {
        sessionHash: 'umiss-s',
        ipHash: 'umiss-ip',
        idempotencyKey: 'never-inserted',
        input: { items: [{ variantId: 'prod-sanie-crash:std-mag', qty: 1 }] },
        nowMs: liveNow,
      }),
    ).rejects.toThrow('UNIQUE constraint failed');

    // Unexpected error in adjustVariantStock
    const adjThrowDb = {
      prepare: db.prepare.bind(db),
      async batch() {
        throw new Error('d1 timeout');
      },
    } as unknown as D1Database;
    await expect(
      adjustVariantStock(adjThrowDb, {
        variantId: 'prod-sanie-crash:std-mag',
        delta: 1,
        reason: 'test',
        actor: 'admin',
      }),
    ).rejects.toThrow('d1 timeout');

    // Mocked I1, I2, I3, I4 violation reporting (and missing results arrays)
    const mockInvDb = {
      prepare: () => ({}),
      async batch() {
        return [
          { results: [{ sku: 'SKU-I1' }] },
          { results: [{ sku: 'SKU-I2' }] },
          { results: [{ sku: 'SKU-I3', reserved: 2, active_sum: 0 }] },
          { results: [{ sku: 'SKU-I4', sold: 1, sold_sum: 0 }] },
        ];
      },
    } as unknown as D1Database;
    const inv = await checkInventoryInvariants(mockInvDb);
    expect(inv.ok).toBe(false);
    expect(inv.violations).toHaveLength(4);

    const mockEmptyDb = {
      prepare: () => ({}),
      async batch() {
        return [{}, {}, {}, {}];
      },
    } as unknown as D1Database;
    expect(await checkInventoryInvariants(mockEmptyDb)).toEqual({ ok: true, violations: [] });

    // Non-Error string throws and missing meta.changes branches
    const nonErrReserveDb = {
      prepare: db.prepare.bind(db),
      async batch(stmts: D1PreparedStatement[]) {
        if (stmts.length > 3) throw 'raw-string-error';
        return db.batch(stmts);
      },
    } as unknown as D1Database;
    await expect(
      reserveStock(nonErrReserveDb, {
        sessionHash: 'str-s',
        ipHash: 'str-ip',
        input: { items: [{ variantId: 'prod-sanie-crash:std-mag', qty: 1 }] },
        nowMs: liveNow,
      }),
    ).rejects.toBe('raw-string-error');

    const nonErrAdjDb = {
      prepare: db.prepare.bind(db),
      async batch() {
        throw 'adj-raw-string';
      },
    } as unknown as D1Database;
    await expect(
      adjustVariantStock(nonErrAdjDb, {
        variantId: 'prod-sanie-crash:std-mag',
        delta: 1,
        reason: 'test',
        actor: 'admin',
      }),
    ).rejects.toBe('adj-raw-string');

    const missingMetaDb = {
      prepare: db.prepare.bind(db),
      async batch(stmts: D1PreparedStatement[]) {
        const res = await db.batch(stmts);
        if (res.length >= 7) {
          return res.map((r, i) => (i === res.length - 1 ? { ...r, meta: {} } : r));
        }
        return res;
      },
    } as unknown as D1Database;
    await expect(
      reserveStock(missingMetaDb, {
        sessionHash: 'mm-s',
        ipHash: 'mm-ip',
        input: { items: [{ variantId: 'prod-sanie-crash:std-mag', qty: 1 }] },
        nowMs: liveNow,
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });

    // Empty meta on releaseExpiredHolds & releaseSessionHold
    const emptyBatchDb = {
      prepare: () => ({ bind: () => ({}) }),
      async batch() {
        return [{}, {}, {}, {}];
      },
    } as unknown as D1Database;
    expect(await releaseExpiredHolds(emptyBatchDb, liveNow)).toEqual({ expiredCount: 0 });
    expect(await releaseSessionHold(emptyBatchDb, 'x', liveNow)).toEqual({ released: false });

    // M11 stock-transition branches (convertHoldToPaidOrder, reacquireStockForLatePayment, cancelPaidOrderWithStock)
    expect(
      await convertHoldToPaidOrder(emptyBatchDb, {
        reservationId: 'r',
        orderId: 'o',
        paidAt: liveNow,
        postStatements: [],
      }),
    ).toEqual({ converted: false });

    expect(
      await reacquireStockForLatePayment(emptyBatchDb, {
        orderId: 'o',
        items: [{ variantId: 'v', qty: 1 }],
        paidAt: liveNow,
        postStatements: [],
      }),
    ).toEqual({ acquired: false });

    const checkFailDb = {
      prepare: () => ({ bind: () => ({}) }),
      async batch() {
        throw new Error('CHECK constraint failed: variants_no_oversell_ck');
      },
    } as unknown as D1Database;
    expect(
      await reacquireStockForLatePayment(checkFailDb, {
        orderId: 'o',
        items: [{ variantId: 'v', qty: 1 }],
        paidAt: liveNow,
        postStatements: [],
      }),
    ).toEqual({ acquired: false });

    const otherFailDb = {
      prepare: () => ({ bind: () => ({}) }),
      async batch() {
        throw 'reacquire-raw-error';
      },
    } as unknown as D1Database;
    await expect(
      reacquireStockForLatePayment(otherFailDb, {
        orderId: 'o',
        items: [{ variantId: 'v', qty: 1 }],
        paidAt: liveNow,
        postStatements: [],
      }),
    ).rejects.toBe('reacquire-raw-error');

    expect(
      await cancelPaidOrderWithStock(emptyBatchDb, {
        orderId: 'o',
        items: [{ variantId: 'v', qty: 1 }],
        restock: true,
        cancelledAt: liveNow,
        postStatements: [],
      }),
    ).toEqual({ cancelled: false });
    expect(
      await cancelPaidOrderWithStock(emptyBatchDb, {
        orderId: 'o',
        items: [{ variantId: 'v', qty: 1 }],
        restock: false,
        cancelledAt: liveNow,
        postStatements: [],
      }),
    ).toEqual({ cancelled: false });

    // M12 extendReservationHoldOnce (succeeds once, second call blocked, missing meta handled)
    const extRes = await reserveStock(db, {
      sessionHash: 'ext-s',
      ipHash: 'ext-ip',
      input: { items: [{ variantId: 'prod-sanie-crash:std-mag', qty: 1 }] },
      nowMs: liveNow,
    });
    expect(
      await extendReservationHoldOnce(db, {
        reservationId: extRes.reservation.id,
        minExpiresAt: liveNow + 32 * 60_000,
        nowMs: liveNow,
      }),
    ).toEqual({ extended: true });
    expect(
      await extendReservationHoldOnce(db, {
        reservationId: extRes.reservation.id,
        minExpiresAt: liveNow + 60 * 60_000,
        nowMs: liveNow + 1000,
      }),
    ).toEqual({ extended: false });
    const emptyRunDb = {
      prepare: () => ({
        bind: () => ({
          async run() {
            return { meta: {} };
          },
        }),
      }),
    } as unknown as D1Database;
    expect(
      await extendReservationHoldOnce(emptyRunDb, {
        reservationId: 'x',
        minExpiresAt: liveNow + 1000,
      }),
    ).toEqual({ extended: false });

    sqlite.close();
  });
});
