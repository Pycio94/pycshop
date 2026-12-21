import { describe, expect, it } from 'vitest';
import {
  buildInPostTrackingUrl,
  formatCarrierCopyText,
  normalizeInPostPoint,
  parseShippingData,
} from '../../src/lib/adapters/shipping/inpost';
import {
  FREE_LOCKER_SHIPPING_THRESHOLD_MINOR,
  getShippingOption,
  getShippingOptions,
  resolveEffectiveParcelSize,
  resolveMaxParcelSize,
} from '../../src/lib/domain/shipping';
import { buildCspDirectives, formatCspHeader } from '../../src/lib/security/csp';

describe('M13 shipping rates, XS Mini gating & free Paczkomat threshold', () => {
  it('computes XS Mini, A, B, C rates accurately', () => {
    expect(getShippingOption('inpost_locker', 'XS').priceMinor).toBe(1199);
    expect(getShippingOption('courier', 'XS').priceMinor).toBe(1499);
    expect(getShippingOption('inpost_locker', 'A').priceMinor).toBe(1699);
    expect(getShippingOption('courier', 'A').priceMinor).toBe(1999);
    expect(getShippingOption('inpost_locker', 'B').priceMinor).toBe(1899);
    expect(getShippingOption('courier', 'B').priceMinor).toBe(2299);
    expect(getShippingOption('inpost_locker', 'C').priceMinor).toBe(2099);
    expect(getShippingOption('courier', 'C').priceMinor).toBe(2599);
  });

  it('automatically gates XS Mini by both dimensions and 3000 g weight cap', () => {
    expect(resolveMaxParcelSize([])).toBe('A');
    expect(resolveMaxParcelSize(['XS', 'XS'])).toBe('XS');
    expect(resolveMaxParcelSize(['XS', 'A'])).toBe('A');
    expect(resolveMaxParcelSize(['A', 'C', 'B'])).toBe('C');

    // Compact XS within 3 kg stays XS
    expect(resolveEffectiveParcelSize([{ parcelSize: 'XS', weightG: 35, qty: 2 }])).toBe('XS');
    // Exact boundary 3000 g stays XS
    expect(resolveEffectiveParcelSize([{ parcelSize: 'XS', weightG: 1500, qty: 2 }])).toBe('XS');
    // Over 3000 g bumps XS -> A automatically
    expect(resolveEffectiveParcelSize([{ parcelSize: 'XS', weightG: 1600, qty: 2 }])).toBe('A');
    // Mixing XS with A bumps to A
    expect(
      resolveEffectiveParcelSize([
        { parcelSize: 'XS', weightG: 35, qty: 1 },
        { parcelSize: 'A', weightG: 45, qty: 1 },
      ]),
    ).toBe('A');
  });

  it('applies free InPost Paczkomat strictly at >= 200,00 zł while keeping courier paid', () => {
    const justBelow = getShippingOptions('XS', FREE_LOCKER_SHIPPING_THRESHOLD_MINOR - 1);
    expect(justBelow.find((o) => o.method === 'inpost_locker')).toMatchObject({
      priceMinor: 1199,
      originalPriceMinor: 1199,
      freeShippingApplied: false,
    });
    expect(justBelow.find((o) => o.method === 'courier')).toMatchObject({
      priceMinor: 1499,
      freeShippingApplied: false,
    });

    const atThreshold = getShippingOptions('A', FREE_LOCKER_SHIPPING_THRESHOLD_MINOR);
    expect(atThreshold.find((o) => o.method === 'inpost_locker')).toMatchObject({
      priceMinor: 0,
      originalPriceMinor: 1699,
      freeShippingApplied: true,
    });
    expect(atThreshold.find((o) => o.method === 'courier')).toMatchObject({
      priceMinor: 1999,
      freeShippingApplied: false,
    });
  });
});

describe('M13 InPost adapter & scoped CSP', () => {
  it('normalizes Geowidget v5 points and rejects invalid codes', () => {
    expect(
      normalizeInPostPoint({
        name: 'waw01a',
        location_description: 'Obok wejścia',
        address_details: {
          street: 'ul. Złota',
          building_number: '44',
          post_code: '00-120',
          city: 'Warszawa',
        },
      }),
    ).toEqual({
      lockerCode: 'WAW01A',
      addressLine: 'ul. Złota 44, 00-120 Warszawa',
      city: 'Warszawa',
      postalCode: '00-120',
      description: 'Obok wejścia',
    });

    expect(normalizeInPostPoint({ name: 'WAW01SAPP' })?.lockerCode).toBe('WAW01SAPP');
    expect(normalizeInPostPoint({ name: 'POP-WAW12' })?.lockerCode).toBe('POP-WAW12');
    expect(normalizeInPostPoint({ name: 'bad!' })).toBeNull();
    expect(normalizeInPostPoint(null)).toBeNull();
  });

  it('builds tracking URLs, parses shipping JSON, and formats carrier copy blocks', () => {
    expect(buildInPostTrackingUrl(' 6200001234567890 ')).toBe(
      'https://inpost.pl/sledzenie-przesylek?number=6200001234567890',
    );

    const lockerJson = JSON.stringify({
      lockerCode: 'waw01a',
      lockerAddress: 'ul. Złota 44, 00-120 Warszawa',
    });
    expect(parseShippingData('inpost_locker', lockerJson)).toEqual({
      kind: 'inpost_locker',
      lockerCode: 'WAW01A',
      lockerAddress: 'ul. Złota 44, 00-120 Warszawa',
    });

    const copyLocker = formatCarrierCopyText({
      publicNumber: 'PYC-2026-0001',
      fullName: 'Jan Kowalski',
      email: 'jan@example.pl',
      phone: '+48501234567',
      shippingMethod: 'inpost_locker',
      shippingData: lockerJson,
      effectiveParcelSize: 'XS',
      totalWeightG: 70,
      items: [{ sku: 'D01-PREZENT-CZERW', title_snapshot: 'Prezent', qty: 2 }],
    });
    expect(copyLocker).toContain('Paczkomat: WAW01A (ul. Złota 44, 00-120 Warszawa)');
    expect(copyLocker).toContain('Gabaryt: XS (Mini)');
    expect(copyLocker).toContain('Waga łączna: 70 g');

    const copyCourier = formatCarrierCopyText({
      publicNumber: 'PYC-2026-0002',
      fullName: 'Anna Nowak',
      email: 'anna@example.pl',
      phone: '600111222',
      shippingMethod: 'courier',
      shippingData: JSON.stringify({
        street: 'Prosta 1',
        postalCode: '00-001',
        city: 'Warszawa',
      }),
      effectiveParcelSize: 'A',
      totalWeightG: 45,
      items: [{ sku: 'D01-MIKOLAJ-STD-MAG', title_snapshot: 'Mikołaj', qty: 1 }],
    });
    expect(copyCourier).toContain('Adres: Prosta 1, 00-001 Warszawa');
  });

  it('scopes InPost Geowidget CSP hosts strictly when enabled', () => {
    const defaultCsp = formatCspHeader(buildCspDirectives());
    expect(defaultCsp).not.toContain('geowidget.inpost.pl');
    expect(defaultCsp).not.toContain('openstreetmap.org');

    const kasaCsp = formatCspHeader(buildCspDirectives({ includeInPostGeowidget: true }));
    expect(kasaCsp).toContain('https://geowidget.inpost.pl');
    expect(kasaCsp).toContain('https://*.openstreetmap.org');
    expect(kasaCsp).toContain('https://*.inpost.pl');
  });
});
