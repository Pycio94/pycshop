import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import payloadHashMigrationSql from '../../migrations/0002_reservation_payload_hash.sql?raw';
import waitlistTokensMigrationSql from '../../migrations/0003_waitlist_tokens.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import orderConsentMigrationSql from '../../migrations/0005_order_consent_version.sql?raw';
import { FakePaymentProvider } from '../../src/lib/adapters/payments/fake';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import { getAdminOrderDetail } from '../../src/lib/domain/admin';
import { applyCatalogSyncToD1 } from '../../src/lib/domain/catalog-sync';
import { checkInventoryInvariants, reserveStock } from '../../src/lib/domain/inventory';
import { createOrderFromHold } from '../../src/lib/domain/orders';

function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

describe('M13 shipping (XS Mini, free Paczkomat >= 200 zł, lockerAddress, admin copy) on workerd + D1', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const liveNow = Date.parse('2026-12-20T18:00:00Z');
  const provider = new FakePaymentProvider('local');

  beforeAll(async () => {
    const stmts = [
      ...splitSql(initialMigrationSql),
      ...splitSql(payloadHashMigrationSql),
      ...splitSql(waitlistTokensMigrationSql),
      ...splitSql(parcelSizeXsMigrationSql),
      ...splitSql(orderConsentMigrationSql),
    ];
    await env.DB.batch(stmts.map((s) => env.DB.prepare(s)));
    await applyCatalogSyncToD1(env.DB, catalog, { nowMs: liveNow - 3_600_000 });
  });

  it('computes XS Mini rate, bumps XS+A -> A, applies free Paczkomat >= 200 zł, and returns carrierCopyText in admin', async () => {
    // 1. Compact XS variant stays XS (11,99 zł Paczkomat / 14,99 zł Kurier)
    const xsHold = await reserveStock(env.DB, {
      sessionHash: 'm13-xs',
      ipHash: 'ip-m13-xs',
      input: { items: [{ variantId: 'prod-prezent-crash:czerw', qty: 1 }] },
      nowMs: liveNow,
    });
    expect(xsHold.reservation.maxParcelSize).toBe('XS');
    expect(xsHold.reservation.totalWeightG).toBe(35);
    expect(
      xsHold.reservation.shippingOptions.find((o) => o.method === 'inpost_locker')?.priceMinor,
    ).toBe(1199);

    const xsOrder = await createOrderFromHold(env.DB, {
      sessionHash: 'm13-xs',
      input: {
        fullName: 'Jan Kowalski',
        email: 'jan@example.pl',
        phone: '+48501234567',
        shippingMethod: 'inpost_locker',
        shippingData: {
          lockerCode: 'WAW01A',
          lockerAddress: 'ul. Złota 44, 00-120 Warszawa',
        },
      },
      paymentProvider: provider,
      nowMs: liveNow,
    });
    expect(xsOrder.summary.shippingMinor).toBe(1199);

    const detail = await getAdminOrderDetail(env.DB, xsOrder.orderId);
    expect(detail?.effectiveParcelSize).toBe('XS');
    expect(detail?.totalWeightG).toBe(35);
    expect(detail?.parsedShipping).toEqual({
      kind: 'inpost_locker',
      lockerCode: 'WAW01A',
      lockerAddress: 'ul. Złota 44, 00-120 Warszawa',
    });
    expect(detail?.carrierCopyText).toContain('WAW01A (ul. Złota 44, 00-120 Warszawa)');
    expect(detail?.carrierCopyText).toContain('Gabaryt: XS (Mini)');

    // 2. Mixing XS + A bumps automatically to A (16,99 zł Paczkomat)
    const mixHold = await reserveStock(env.DB, {
      sessionHash: 'm13-mix',
      ipHash: 'ip-m13-mix',
      input: {
        items: [
          { variantId: 'prod-prezent-crash:nieb', qty: 1 },
          { variantId: 'prod-mikolaj-crash:std-mag', qty: 1 },
        ],
      },
      nowMs: liveNow,
    });
    expect(mixHold.reservation.maxParcelSize).toBe('A');
    expect(
      mixHold.reservation.shippingOptions.find((o) => o.method === 'inpost_locker')?.priceMinor,
    ).toBe(1699);

    // 3. Free Paczkomat >= 200,00 zł (override price_minor on a high-value variant in test DB)
    await env.DB.prepare(
      "UPDATE variants SET price_minor = 21000 WHERE id = 'prod-sanie-crash:std-mag'",
    ).run();
    const freeHold = await reserveStock(env.DB, {
      sessionHash: 'm13-free',
      ipHash: 'ip-m13-free',
      input: { items: [{ variantId: 'prod-sanie-crash:std-mag', qty: 1 }] },
      nowMs: liveNow,
    });
    expect(freeHold.reservation.subtotalMinor).toBe(21000);
    expect(
      freeHold.reservation.shippingOptions.find((o) => o.method === 'inpost_locker'),
    ).toMatchObject({ priceMinor: 0, freeShippingApplied: true });
    expect(freeHold.reservation.shippingOptions.find((o) => o.method === 'courier')).toMatchObject({
      priceMinor: 1999,
      freeShippingApplied: false,
    });

    const freeOrder = await createOrderFromHold(env.DB, {
      sessionHash: 'm13-free',
      input: {
        fullName: 'Ewa Test',
        email: 'ewa@example.pl',
        phone: '600111222',
        shippingMethod: 'inpost_locker',
        shippingData: { lockerCode: 'KRA12M' },
      },
      paymentProvider: provider,
      nowMs: liveNow,
    });
    expect(freeOrder.summary.shippingMinor).toBe(0);
    expect(freeOrder.summary.totalMinor).toBe(21000);

    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });

  it('re-running 0004_parcel_size_xs.sql preserves existing reservation_items and order_items with zero FK violations', async () => {
    const beforeOrders = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM order_items').first<{
      cnt: number;
    }>();
    const beforeRes = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM reservation_items').first<{
      cnt: number;
    }>();
    expect(beforeOrders?.cnt).toBeGreaterThan(0);
    expect(beforeRes?.cnt).toBeGreaterThan(0);

    const migrationStmts = splitSql(parcelSizeXsMigrationSql);
    await env.DB.batch(migrationStmts.map((s) => env.DB.prepare(s)));

    const afterOrders = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM order_items').first<{
      cnt: number;
    }>();
    const afterRes = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM reservation_items').first<{
      cnt: number;
    }>();
    expect(afterOrders?.cnt).toBe(beforeOrders?.cnt);
    expect(afterRes?.cnt).toBe(beforeRes?.cnt);

    const fkCheck = await env.DB.prepare('PRAGMA foreign_key_check').all();
    expect(fkCheck.results).toEqual([]);
  });
});
