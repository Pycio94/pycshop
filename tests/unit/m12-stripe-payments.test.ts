import { describe, expect, it, vi } from 'vitest';
import {
  STRIPE_API_BASE,
  STRIPE_CHECKOUT_MIN_TTL_SEC,
  StripePaymentProvider,
  verifyStripeSignature,
} from '../../src/lib/adapters/payments/stripe';
import { createPaymentProvider } from '../../src/lib/adapters/payments';
import { buildCspDirectives, formatCspHeader } from '../../src/lib/security/csp';
import { parseServerEnv, resolvePaymentConfig } from '../../src/lib/security/env';

async function signStripePayload(
  rawBody: string,
  secret: string,
  timestampSec: number,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestampSec}.${rawBody}`),
  );
  const hex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `t=${timestampSec},v1=${hex}`;
}

describe('M12 Stripe signature verification', () => {
  const secret = 'whsec_test_secret_123456';
  const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
  const nowSec = 1_760_000_000;

  it('accepts a valid signature within tolerance and supports rotation with multiple v1 values', async () => {
    const valid = await signStripePayload(body, secret, nowSec - 60);
    expect(
      await verifyStripeSignature({
        rawBody: body,
        signatureHeader: valid,
        webhookSecret: secret,
        nowSec,
      }),
    ).toBe(true);

    const rotated = `${valid.replace(/^t=\d+,/, `t=${nowSec - 60},v1=deadbeef,`)},v1=cafebabe`;
    expect(
      await verifyStripeSignature({
        rawBody: body,
        signatureHeader: rotated,
        webhookSecret: secret,
        nowSec,
      }),
    ).toBe(true);
  });

  it('rejects bad signature, tampered body, missing header, and stale/future timestamps', async () => {
    const valid = await signStripePayload(body, secret, nowSec);
    expect(
      await verifyStripeSignature({
        rawBody: body,
        signatureHeader: null,
        webhookSecret: secret,
        nowSec,
      }),
    ).toBe(false);
    expect(
      await verifyStripeSignature({
        rawBody: `${body} `,
        signatureHeader: valid,
        webhookSecret: secret,
        nowSec,
      }),
    ).toBe(false);
    expect(
      await verifyStripeSignature({
        rawBody: body,
        signatureHeader: `t=${nowSec},v1=0000`,
        webhookSecret: secret,
        nowSec,
      }),
    ).toBe(false);
    expect(
      await verifyStripeSignature({
        rawBody: body,
        signatureHeader: await signStripePayload(body, secret, nowSec - 301),
        webhookSecret: secret,
        nowSec,
      }),
    ).toBe(false);
    expect(
      await verifyStripeSignature({
        rawBody: body,
        signatureHeader: await signStripePayload(body, secret, nowSec + 301),
        webhookSecret: secret,
        nowSec,
      }),
    ).toBe(false);
  });
});

describe('M12 StripePaymentProvider', () => {
  const secretKey = 'sk_test_abc123';
  const webhookSecret = 'whsec_test_xyz789';
  const fixedNowMs = 1_760_000_000_000;
  const fixedNowSec = fixedNowMs / 1000;

  it('creates a PLN Hosted Checkout session with card, blik, p24, line_items, and safe expires_at', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe(`${STRIPE_API_BASE}/checkout/sessions`);
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe(`Bearer ${secretKey}`);
      expect(headers.get('idempotency-key')).toBe('idem-order-1');

      const params = new URLSearchParams(String(init?.body));
      expect(params.get('mode')).toBe('payment');
      expect(params.get('currency')).toBe('pln');
      expect(params.get('locale')).toBe('pl');
      expect(params.get('payment_method_types[0]')).toBeNull();
      expect(Number(params.get('expires_at'))).toBeGreaterThanOrEqual(
        fixedNowSec + STRIPE_CHECKOUT_MIN_TTL_SEC,
      );
      expect(params.get('payment_intent_data[metadata][order_id]')).toBe('ord-1');
      expect(params.get('line_items[0][price_data][unit_amount]')).toBe('4900');
      expect(params.get('line_items[1][price_data][unit_amount]')).toBe('1699');

      return new Response(
        JSON.stringify({
          id: 'cs_test_123',
          url: 'https://checkout.stripe.com/c/pay/cs_test_123',
        }),
        { status: 200 },
      );
    });

    const provider = new StripePaymentProvider({
      secretKey,
      webhookSecret,
      mode: 'test',
      fetchImpl: fetchMock as typeof fetch,
      nowMs: () => fixedNowMs,
    });

    const res = await provider.createPayment({
      reservationId: 'res-1',
      orderId: 'ord-1',
      publicNumber: 'PYC-2026-0001',
      amountMinor: 6599,
      currency: 'PLN',
      customerEmail: 'jan@example.pl',
      customerName: 'Jan Kowalski',
      description: 'pycshop PYC-2026-0001',
      lineItems: [
        { name: 'Mikołaj Crash — Standard', unitAmountMinor: 4900, qty: 1 },
        { name: 'Dostawa: InPost Paczkomat 24/7', unitAmountMinor: 1699, qty: 1 },
      ],
      successUrl: 'https://pycshop.pl/zamowienie/tok?paid=1',
      cancelUrl: 'https://pycshop.pl/kasa?cancelled=1',
      idempotencyKey: 'idem-order-1',
    });

    expect(res).toEqual({
      provider: 'stripe',
      providerRef: 'cs_test_123',
      status: 'pending',
      redirectUrl: 'https://checkout.stripe.com/c/pay/cs_test_123',
      mode: 'test',
    });
  });

  it('surfaces safe Stripe error code/param/message on non-2xx responses', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'parameter_invalid_empty',
              param: 'payment_method_types',
              message: 'The payment method type provided: blik is invalid.',
            },
          }),
          { status: 400 },
        ),
    );
    const provider = new StripePaymentProvider({
      secretKey,
      webhookSecret,
      mode: 'test',
      fetchImpl: fetchMock as typeof fetch,
      nowMs: () => fixedNowMs,
    });

    await expect(
      provider.createPayment({
        reservationId: 'res-1',
        amountMinor: 1000,
        currency: 'PLN',
        customerEmail: 'a@b.pl',
        customerName: 'A B',
        description: 'test',
      }),
    ).rejects.toThrow(
      'Stripe create session failed (400): code=parameter_invalid_empty param=payment_method_types',
    );
  });

  it('never binds `this` to the provider instance when invoking fetch (workerd Illegal invocation guard)', async () => {
    const strictFetch = function (this: unknown) {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'cs_test_strict',
            url: 'https://checkout.stripe.com/c/pay/cs_test_strict',
          }),
          { status: 200 },
        ),
      );
    };

    const provider = new StripePaymentProvider({
      secretKey,
      webhookSecret,
      mode: 'test',
      fetchImpl: strictFetch as typeof fetch,
      nowMs: () => fixedNowMs,
    });

    const res = await provider.createPayment({
      reservationId: 'res-strict',
      amountMinor: 1000,
      currency: 'PLN',
      customerEmail: 'a@b.pl',
      customerName: 'A B',
      description: 'test',
    });
    expect(res.providerRef).toBe('cs_test_strict');
  });

  it('rejects non-Stripe redirect URLs', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: 'cs_test_bad', url: 'https://evil.example/pay' }), {
          status: 200,
        }),
    );
    const provider = new StripePaymentProvider({
      secretKey,
      webhookSecret,
      mode: 'test',
      fetchImpl: fetchMock as typeof fetch,
      nowMs: () => fixedNowMs,
    });

    await expect(
      provider.createPayment({
        reservationId: 'res-1',
        amountMinor: 1000,
        currency: 'PLN',
        customerEmail: 'a@b.pl',
        customerName: 'A B',
        description: 'test',
      }),
    ).rejects.toThrow('invalid checkout session');
  });

  it('maps Stripe webhook events accurately and returns null for unpaid async completion / unknown types', async () => {
    const provider = new StripePaymentProvider({
      secretKey,
      webhookSecret,
      mode: 'test',
      nowMs: () => fixedNowMs,
    });

    const makeReq = async (payload: object, valid = true) => {
      const raw = JSON.stringify(payload);
      const sig = valid
        ? await signStripePayload(raw, webhookSecret, fixedNowSec)
        : `t=${fixedNowSec},v1=bad`;
      return new Request('https://pycshop.pl/api/v1/webhooks/payments', {
        method: 'POST',
        headers: { 'Stripe-Signature': sig },
        body: raw,
      });
    };

    const paid = await provider.parseWebhook(
      await makeReq({
        id: 'evt_paid',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_1',
            payment_status: 'paid',
            amount_total: 6599,
            payment_intent: 'pi_1',
            metadata: { order_id: 'ord-1' },
          },
        },
      }),
    );
    expect(paid).toMatchObject({
      eventId: 'evt_paid',
      type: 'payment.succeeded',
      providerRef: 'cs_1',
      amountMinor: 6599,
      orderId: 'ord-1',
      paymentIntentId: 'pi_1',
    });

    // Unpaid async P24 completion must NOT trigger fulfilment
    const unpaid = await provider.parseWebhook(
      await makeReq({
        id: 'evt_unpaid',
        type: 'checkout.session.completed',
        data: { object: { id: 'cs_2', payment_status: 'unpaid', amount_total: 6599 } },
      }),
    );
    expect(unpaid).toBeNull();

    const asyncPaid = await provider.parseWebhook(
      await makeReq({
        id: 'evt_async_ok',
        type: 'checkout.session.async_payment_succeeded',
        data: { object: { id: 'cs_2', amount_total: 6599, metadata: { order_id: 'ord-2' } } },
      }),
    );
    expect(asyncPaid?.type).toBe('payment.succeeded');

    const asyncFail = await provider.parseWebhook(
      await makeReq({
        id: 'evt_async_fail',
        type: 'checkout.session.async_payment_failed',
        data: { object: { id: 'cs_2' } },
      }),
    );
    expect(asyncFail?.type).toBe('payment.failed');

    const expired = await provider.parseWebhook(
      await makeReq({
        id: 'evt_exp',
        type: 'checkout.session.expired',
        data: { object: { id: 'cs_3' } },
      }),
    );
    expect(expired?.type).toBe('payment.expired');

    const refunded = await provider.parseWebhook(
      await makeReq({
        id: 'evt_ref',
        type: 'charge.refunded',
        data: {
          object: {
            id: 'ch_1',
            payment_intent: 'pi_1',
            amount_refunded: 6599,
            metadata: { order_id: 'ord-1' },
          },
        },
      }),
    );
    expect(refunded).toMatchObject({
      type: 'payment.refunded',
      providerRef: 'pi_1',
      orderId: 'ord-1',
    });

    const unknown = await provider.parseWebhook(
      await makeReq({
        id: 'evt_other',
        type: 'customer.created',
        data: { object: { id: 'cus_1' } },
      }),
    );
    expect(unknown).toBeNull();

    await expect(
      provider.parseWebhook(
        await makeReq(
          { id: 'evt_bad', type: 'checkout.session.expired', data: { object: { id: 'cs_x' } } },
          false,
        ),
      ),
    ).rejects.toThrow('Invalid Stripe webhook signature');
  });

  it('resolves payment_intent from cs_ session before refunding', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith('/checkout/sessions/cs_test_ref')) {
        return new Response(
          JSON.stringify({
            id: 'cs_test_ref',
            payment_status: 'paid',
            amount_total: 4900,
            payment_intent: 'pi_resolved_99',
          }),
          { status: 200 },
        );
      }
      expect(target).toBe(`${STRIPE_API_BASE}/refunds`);
      const params = new URLSearchParams(String(init?.body));
      expect(params.get('payment_intent')).toBe('pi_resolved_99');
      expect(params.get('amount')).toBe('4900');
      const headers = new Headers(init?.headers);
      expect(headers.get('idempotency-key')).toBe('refund_cs_test_ref_4900');
      return new Response(JSON.stringify({ id: 're_test_1', amount: 4900, status: 'succeeded' }), {
        status: 200,
      });
    });

    const provider = new StripePaymentProvider({
      secretKey,
      webhookSecret,
      mode: 'test',
      fetchImpl: fetchMock as typeof fetch,
    });

    const res = await provider.refund('cs_test_ref', 4900);
    expect(res).toEqual({
      providerRef: 'cs_test_ref',
      refundRef: 're_test_1',
      amountMinor: 4900,
      status: 'refunded',
    });
  });

  it('rejects oversized webhook payloads', async () => {
    const provider = new StripePaymentProvider({ secretKey, webhookSecret, mode: 'test' });
    const req = new Request('https://pycshop.pl/api/v1/webhooks/payments', {
      method: 'POST',
      headers: { 'Content-Length': '70000' },
      body: 'x',
    });
    await expect(provider.parseWebhook(req)).rejects.toThrow('maximum size');
  });
});

describe('M12 resolvePaymentConfig & CSP policy', () => {
  it('enforces strict environment guards', () => {
    expect(() => resolvePaymentConfig(parseServerEnv({ ENVIRONMENT: 'production' }))).toThrow();

    expect(() =>
      resolvePaymentConfig(
        parseServerEnv({
          ENVIRONMENT: 'production',
          STRIPE_SECRET_KEY: 'sk_test_123',
          STRIPE_WEBHOOK_SECRET: 'whsec_123',
        }),
      ),
    ).toThrow();

    expect(
      resolvePaymentConfig(
        parseServerEnv({
          ENVIRONMENT: 'production',
          STRIPE_SECRET_KEY: 'sk_live_123',
          STRIPE_WEBHOOK_SECRET: 'whsec_123',
        }),
      ),
    ).toEqual({
      provider: 'stripe',
      secretKey: 'sk_live_123',
      webhookSecret: 'whsec_123',
      mode: 'live',
    });

    expect(() =>
      resolvePaymentConfig(
        parseServerEnv({
          ENVIRONMENT: 'staging',
          STRIPE_SECRET_KEY: 'sk_live_123',
          STRIPE_WEBHOOK_SECRET: 'whsec_123',
        }),
      ),
    ).toThrow('staging');

    expect(createPaymentProvider(parseServerEnv({ ENVIRONMENT: 'local' })).providerName).toBe(
      'fake',
    );

    expect(
      createPaymentProvider(
        parseServerEnv({
          ENVIRONMENT: 'staging',
          STRIPE_SECRET_KEY: 'sk_test_123',
          STRIPE_WEBHOOK_SECRET: 'whsec_123',
        }),
      ),
    ).toMatchObject({ providerName: 'stripe', mode: 'test' });
  });

  it('builds canonical CSP without script/style-elem unsafe-inline or js.stripe.com', () => {
    const directives = buildCspDirectives();
    const header = formatCspHeader(directives);
    expect(header).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(directives['script-src']).not.toContain("'unsafe-inline'");
    expect(directives['script-src']).not.toContain("'unsafe-eval'");
    expect(directives['style-src-elem']).not.toContain("'unsafe-inline'");
    expect(header).not.toContain('js.stripe.com');
    expect(header).toContain("form-action 'self' https://checkout.stripe.com");
    expect(header).toContain("frame-ancestors 'none'");
  });
});
