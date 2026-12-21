import { describe, expect, it } from 'vitest';
import { FakePaymentProvider } from '../../src/lib/adapters/payments/fake';
import { parseStoredCart, reconcileCartWithCatalog } from '../../src/lib/client/cart-store';
import {
  getShippingOption,
  getShippingOptions,
  resolveMaxParcelSize,
} from '../../src/lib/domain/shipping';

describe('shipping domain calculator', () => {
  it('resolves max parcel size with C > B > A and defaults to A', () => {
    expect(resolveMaxParcelSize([])).toBe('A');
    expect(resolveMaxParcelSize(['A'])).toBe('A');
    expect(resolveMaxParcelSize(['A', 'B'])).toBe('B');
    expect(resolveMaxParcelSize(['B', 'C', 'A'])).toBe('C');
  });

  it('returns flat integer-grosz PLN rates for inpost_locker and courier', () => {
    expect(getShippingOption('inpost_locker', 'A')).toEqual({
      method: 'inpost_locker',
      parcelSize: 'A',
      priceMinor: 1699,
      originalPriceMinor: 1699,
      freeShippingApplied: false,
      currency: 'PLN',
    });
    expect(getShippingOption('inpost_locker', 'B').priceMinor).toBe(1899);
    expect(getShippingOption('inpost_locker', 'C').priceMinor).toBe(2099);

    expect(getShippingOption('courier', 'A').priceMinor).toBe(1999);
    expect(getShippingOption('courier', 'B').priceMinor).toBe(2299);
    expect(getShippingOption('courier', 'C').priceMinor).toBe(2599);

    expect(getShippingOptions('B')).toHaveLength(2);
  });
});

describe('cart-store pure parsing and catalog reconciliation', () => {
  it('rejects malformed JSON, wrong versions, invalid qty, and strips tampered fields', () => {
    expect(parseStoredCart(null)).toEqual([]);
    expect(parseStoredCart('{not-json')).toEqual([]);
    expect(parseStoredCart('[]')).toEqual([]);
    expect(parseStoredCart(JSON.stringify({ version: 2, items: [] }))).toEqual([]);

    const tampered = JSON.stringify({
      version: 1,
      items: [
        { variantId: 'v1', qty: 1, priceMinor: 1, label: 'Hacked' },
        { variantId: 'v1', qty: 2 },
        { variantId: 'bad-zero', qty: 0 },
        { variantId: 'bad-neg', qty: -3 },
        { variantId: 'bad-float', qty: 1.5 },
        { variantId: '   ', qty: 1 },
        null,
      ],
    });
    expect(parseStoredCart(tampered)).toEqual([{ variantId: 'v1', qty: 3 }]);
  });

  it('prunes unknown variants and clamps qty to maxPerOrder and drop maxItemsPerOrder', () => {
    const catalog = {
      drop: {
        id: 'drop-1',
        slug: 'drop-1',
        title: 'Drop #01',
        opensAt: '2026-12-20T17:00:00Z',
        closesAt: null,
        maxItemsPerOrder: 3,
      },
      variants: {
        v1: {
          id: 'v1',
          sku: 'SKU-1',
          productId: 'p1',
          productSlug: 'p1',
          productTitle: 'Product 1',
          label: 'Std',
          priceMinor: 4900,
          maxPerOrder: 2,
          thumbUrl: '/img.svg',
          thumbAlt: 'img',
        },
        v2: {
          id: 'v2',
          sku: 'SKU-2',
          productId: 'p2',
          productSlug: 'p2',
          productTitle: 'Product 2',
          label: 'Std',
          priceMinor: 3900,
          maxPerOrder: 2,
          thumbUrl: '/img2.svg',
          thumbAlt: 'img2',
        },
      },
    };

    const result = reconcileCartWithCatalog(
      [
        { variantId: 'ghost', qty: 1 },
        { variantId: 'v1', qty: 5 },
        { variantId: 'v2', qty: 2 },
      ],
      catalog,
    );

    expect(result.items).toEqual([
      { variantId: 'v1', qty: 2 },
      { variantId: 'v2', qty: 1 },
    ]);
    expect(result.prunedCount).toBe(3);
  });
});

describe('FakePaymentProvider', () => {
  it('fails closed in production', () => {
    expect(() => new FakePaymentProvider('production')).toThrow(/disabled in production/i);
  });

  it('creates deterministic test payment sessions outside production', async () => {
    const provider = new FakePaymentProvider('local');
    const result = await provider.createPayment({
      reservationId: '01TEST',
      amountMinor: 6599,
      currency: 'PLN',
      customerEmail: 'jan@example.pl',
      customerName: 'Jan Kowalski',
      description: 'Test checkout',
    });

    expect(result).toEqual({
      provider: 'fake',
      providerRef: 'fake_pay_01TEST',
      status: 'test_authorized',
      redirectUrl: null,
      mode: 'test',
    });

    await expect(
      provider.createPayment({
        reservationId: '01TEST',
        amountMinor: 0,
        currency: 'PLN',
        customerEmail: 'jan@example.pl',
        customerName: 'Jan Kowalski',
        description: 'Bad amount',
      }),
    ).rejects.toThrow();

    const refund = await provider.refund('fake_pay_01TEST', 6599);
    expect(refund.status).toBe('refunded');
  });
});
