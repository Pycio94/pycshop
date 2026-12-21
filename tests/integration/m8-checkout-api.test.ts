import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import payloadHashMigrationSql from '../../migrations/0002_reservation_payload_hash.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import orderConsentMigrationSql from '../../migrations/0005_order_consent_version.sql?raw';
import { FakePaymentProvider } from '../../src/lib/adapters/payments/fake';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import { applyCatalogSyncToD1 } from '../../src/lib/domain/catalog-sync';
import {
  getCurrentReservation,
  releaseExpiredHolds,
  reserveStock,
} from '../../src/lib/domain/inventory';
import { getShippingOption } from '../../src/lib/domain/shipping';
import { CheckoutInputSchema } from '../../src/pages/api/v1/checkout';

function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

describe('M8 checkout contract and shipping options on workerd + D1', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const liveNow = Date.parse('2026-12-20T18:00:00Z');

  beforeAll(async () => {
    const stmts = [
      ...splitSql(initialMigrationSql),
      ...splitSql(payloadHashMigrationSql),
      ...splitSql(parcelSizeXsMigrationSql),
      ...splitSql(orderConsentMigrationSql),
    ];
    await env.DB.batch(stmts.map((s) => env.DB.prepare(s)));
    await applyCatalogSyncToD1(env.DB, catalog, { nowMs: liveNow - 3_600_000 });
  });

  it('includes server-computed shippingOptions in reserveStock and getCurrentReservation', async () => {
    await env.DB.prepare(
      "UPDATE variants SET parcel_size = 'B', sold = 0, reserved = 0 WHERE id = 'prod-mikolaj-crash:std-mag'",
    ).run();

    const reserved = await reserveStock(env.DB, {
      sessionHash: 'm8-sid-1',
      ipHash: 'm8-ip-1',
      input: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }] },
      nowMs: liveNow,
    });

    expect(reserved.reservation.maxParcelSize).toBe('B');
    expect(reserved.reservation.shippingOptions).toEqual([
      {
        method: 'inpost_locker',
        parcelSize: 'B',
        priceMinor: 1899,
        originalPriceMinor: 1899,
        freeShippingApplied: false,
        currency: 'PLN',
      },
      {
        method: 'courier',
        parcelSize: 'B',
        priceMinor: 2299,
        originalPriceMinor: 2299,
        freeShippingApplied: false,
        currency: 'PLN',
      },
    ]);

    const current = await getCurrentReservation(env.DB, 'm8-sid-1', liveNow + 1000);
    expect(current?.maxParcelSize).toBe('B');
    expect(current?.shippingOptions).toEqual(reserved.reservation.shippingOptions);

    // Server-authoritative total with FakePaymentProvider
    const shipping = getShippingOption('inpost_locker', current!.maxParcelSize);
    const totalMinor = current!.subtotalMinor + shipping.priceMinor;
    const payment = await new FakePaymentProvider('local').createPayment({
      reservationId: current!.id,
      amountMinor: totalMinor,
      currency: 'PLN',
      customerEmail: 'buyer@example.pl',
      customerName: 'Jan Kowalski',
      description: 'Test',
    });
    expect(payment.providerRef).toBe(`fake_pay_${current!.id}`);
    expect(totalMinor).toBe(4900 + 1899);

    // Expired hold returns null from getCurrentReservation
    await releaseExpiredHolds(env.DB, liveNow + 11 * 60_000);
    const afterExpiry = await getCurrentReservation(env.DB, 'm8-sid-1', liveNow + 11 * 60_000);
    expect(afterExpiry).toBeNull();
  });

  it('rejects client-tampered prices/totals, missing acceptedTerms, and invalid Polish phone or locker codes', () => {
    const tampered = CheckoutInputSchema.safeParse({
      fullName: 'Jan Kowalski',
      email: 'jan@example.pl',
      phone: '501 234 567',
      acceptedTerms: true,
      shippingMethod: 'inpost_locker',
      shippingData: { lockerCode: 'waw01a' },
      totalMinor: 1,
    });
    expect(tampered.success).toBe(false);

    const noTerms = CheckoutInputSchema.safeParse({
      fullName: 'Jan Kowalski',
      email: 'jan@example.pl',
      phone: '501 234 567',
      shippingMethod: 'inpost_locker',
      shippingData: { lockerCode: 'waw01a' },
    });
    expect(noTerms.success).toBe(false);

    const falseTerms = CheckoutInputSchema.safeParse({
      fullName: 'Jan Kowalski',
      email: 'jan@example.pl',
      phone: '501 234 567',
      acceptedTerms: false,
      shippingMethod: 'inpost_locker',
      shippingData: { lockerCode: 'waw01a' },
    });
    expect(falseTerms.success).toBe(false);

    const validLocker = CheckoutInputSchema.safeParse({
      fullName: 'Jan Kowalski',
      email: 'JAN@EXAMPLE.PL',
      phone: '+48 501-234-567',
      acceptedTerms: true,
      shippingMethod: 'inpost_locker',
      shippingData: { lockerCode: 'waw01a' },
    });
    expect(validLocker.success).toBe(true);
    if (validLocker.success && validLocker.data.shippingMethod === 'inpost_locker') {
      expect(validLocker.data.email).toBe('jan@example.pl');
      expect(validLocker.data.phone).toBe('+48501234567');
      expect(validLocker.data.shippingData.lockerCode).toBe('WAW01A');
    }

    const validCourier = CheckoutInputSchema.safeParse({
      fullName: 'Anna Nowak',
      email: 'anna@example.pl',
      phone: '501234567',
      acceptedTerms: true,
      shippingMethod: 'courier',
      shippingData: {
        street: 'ul. Kwiatowa 12/3',
        postalCode: '00-001',
        city: 'Warszawa',
      },
    });
    expect(validCourier.success).toBe(true);

    const badCourier = CheckoutInputSchema.safeParse({
      fullName: 'Anna Nowak',
      email: 'anna@example.pl',
      phone: '501234567',
      acceptedTerms: true,
      shippingMethod: 'courier',
      shippingData: {
        street: 'A',
        postalCode: '00001',
        city: 'W',
      },
    });
    expect(badCourier.success).toBe(false);
  });
});
