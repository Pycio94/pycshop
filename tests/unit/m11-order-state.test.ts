import { describe, expect, it } from 'vitest';
import {
  enforceOrderStatusRateLimit,
  resetMemoryRateLimits,
} from '../../src/lib/adapters/rate-limit';
import {
  canTransitionOrderStatus,
  maskEmail,
  maskFullName,
  maskPhone,
  maskShippingSummary,
} from '../../src/lib/domain/order-state';

describe('order-state transition matrix', () => {
  it('allows valid lifecycle transitions and blocks invalid/terminal ones', () => {
    expect(canTransitionOrderStatus('pending_payment', 'paid')).toBe(true);
    expect(canTransitionOrderStatus('pending_payment', 'expired')).toBe(true);
    expect(canTransitionOrderStatus('expired', 'paid')).toBe(true);
    expect(canTransitionOrderStatus('expired', 'refund_required')).toBe(true);
    expect(canTransitionOrderStatus('paid', 'packed')).toBe(true);
    expect(canTransitionOrderStatus('paid', 'cancelled')).toBe(true);
    expect(canTransitionOrderStatus('packed', 'shipped')).toBe(true);
    expect(canTransitionOrderStatus('shipped', 'delivered')).toBe(true);
    expect(canTransitionOrderStatus('cancelled', 'refunded')).toBe(true);
    expect(canTransitionOrderStatus('refund_required', 'refunded')).toBe(true);

    // Invalid / backwards / terminal
    expect(canTransitionOrderStatus('delivered', 'cancelled')).toBe(false);
    expect(canTransitionOrderStatus('refunded', 'paid')).toBe(false);
    expect(canTransitionOrderStatus('paid', 'pending_payment')).toBe(false);
    expect(canTransitionOrderStatus('shipped', 'cancelled')).toBe(false);
    expect(canTransitionOrderStatus('pending_payment', 'shipped')).toBe(false);
  });
});

describe('PII masking helpers for /zamowienie/[token]', () => {
  it('masks email, phone, full name, and shipping destination safely', () => {
    expect(maskEmail('jan.kowalski@example.pl')).toBe('j***@example.pl');
    expect(maskEmail('bad')).toBe('***');

    expect(maskPhone('+48 501 234 567')).toBe('*** *** 567');
    expect(maskPhone('1')).toBe('***');

    expect(maskFullName('Jan Kowalski')).toBe('Jan K.');
    expect(maskFullName('Anna')).toBe('A***');
    expect(maskFullName('')).toBe('***');

    expect(maskShippingSummary('inpost_locker', JSON.stringify({ lockerCode: 'WAW01A' }))).toBe(
      'InPost Paczkomat WAW01A',
    );
    expect(
      maskShippingSummary(
        'courier',
        JSON.stringify({ street: 'ul. Tajna 12', postalCode: '00-001', city: 'Warszawa' }),
      ),
    ).toBe('Kurier — Warszawa');
    expect(maskShippingSummary('courier', '{bad')).toBe('Kurier');
  });
});

describe('order status rate limit (30/min per ip_hash)', () => {
  it('allows 30 requests per minute and rejects the 31st with 429', async () => {
    resetMemoryRateLimits();
    const now = Date.parse('2026-12-20T18:00:00Z');
    for (let i = 0; i < 30; i++) {
      await expect(enforceOrderStatusRateLimit({ ipHash: 'ip-ord-1', nowMs: now })).resolves.toBe(
        undefined,
      );
    }
    await expect(
      enforceOrderStatusRateLimit({ ipHash: 'ip-ord-1', nowMs: now }),
    ).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      status: 429,
    });
  });
});
