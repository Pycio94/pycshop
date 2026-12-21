import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import payloadHashMigrationSql from '../../migrations/0002_reservation_payload_hash.sql?raw';
import waitlistTokensMigrationSql from '../../migrations/0003_waitlist_tokens.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import orderConsentMigrationSql from '../../migrations/0005_order_consent_version.sql?raw';
import { STRIPE_API_BASE, StripePaymentProvider } from '../../src/lib/adapters/payments/stripe';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import { applyCatalogSyncToD1 } from '../../src/lib/domain/catalog-sync';
import {
  checkInventoryInvariants,
  releaseExpiredHolds,
  reserveStock,
} from '../../src/lib/domain/inventory';
import {
  createOrderFromHold,
  markOrderRefunded,
  processPaymentWebhookEvent,
  STRIPE_HOLD_EXTENSION_MS,
} from '../../src/lib/domain/orders';

function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function signStripeBody(rawBody: string, secret: string, tsSec: number): Promise<string> {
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
    new TextEncoder().encode(`${tsSec}.${rawBody}`),
  );
  const hex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `t=${tsSec},v1=${hex}`;
}

describe('M12 Stripe webhook & checkout lifecycle on real workerd + D1', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const liveNow = Date.parse('2026-12-20T18:00:00Z');
  const liveNowSec = Math.floor(liveNow / 1000);
  const secretKey = 'sk_test_workerd_123';
  const webhookSecret = 'whsec_test_workerd_456';
  const siteUrl = 'https://pycshop-staging.krepiec15.workers.dev';
  const ownerEmail = 'owner@pycshop.pl';

  let sessionCounter = 0;
  let refundCalls = 0;
  const mockSessionState = new Map<
    string,
    { payment_status: string; status: string; amount_total: number; payment_intent: string }
  >();

  const stripeFetch: typeof fetch = async (url, init) => {
    const target = String(url);
    if (target === `${STRIPE_API_BASE}/checkout/sessions` && init?.method === 'POST') {
      sessionCounter += 1;
      const body = new URLSearchParams(String(init.body));
      let total = 0;
      for (let i = 0; body.has(`line_items[${i}][price_data][unit_amount]`); i++) {
        total +=
          Number(body.get(`line_items[${i}][price_data][unit_amount]`)) *
          Number(body.get(`line_items[${i}][quantity]`));
      }
      const id = `cs_test_w_${sessionCounter}`;
      mockSessionState.set(id, {
        payment_status: 'unpaid',
        status: 'open',
        amount_total: total,
        payment_intent: `pi_test_w_${sessionCounter}`,
      });
      return new Response(JSON.stringify({ id, url: `https://checkout.stripe.com/c/pay/${id}` }), {
        status: 200,
      });
    }

    if (target.startsWith(`${STRIPE_API_BASE}/checkout/sessions/`)) {
      const id = decodeURIComponent(target.split('/').pop() ?? '');
      const state = mockSessionState.get(id);
      if (!state) return new Response('not found', { status: 404 });
      return new Response(JSON.stringify({ id, ...state }), { status: 200 });
    }

    if (target === `${STRIPE_API_BASE}/refunds` && init?.method === 'POST') {
      refundCalls += 1;
      return new Response(
        JSON.stringify({ id: `re_test_w_${refundCalls}`, amount: 6599, status: 'succeeded' }),
        { status: 200 },
      );
    }

    return new Response('unexpected', { status: 500 });
  };

  const stripeProvider = new StripePaymentProvider({
    secretKey,
    webhookSecret,
    mode: 'test',
    fetchImpl: stripeFetch,
    nowMs: () => liveNow,
  });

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

  async function resetVariant(id: string, editionSize: number) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM payment_events'),
      env.DB.prepare('DELETE FROM payments'),
      env.DB.prepare('DELETE FROM order_items'),
      env.DB.prepare('DELETE FROM orders'),
      env.DB.prepare('DELETE FROM reservation_items'),
      env.DB.prepare('DELETE FROM reservations'),
      env.DB.prepare('UPDATE variants SET stock_adjustment = 0, sold = 0, reserved = 0'),
      env.DB.prepare('UPDATE variants SET edition_size = ? WHERE id = ?').bind(editionSize, id),
    ]);
  }

  async function makeStripeOrder(sid: string, variantId: string, nowMs = liveNow) {
    await reserveStock(env.DB, {
      sessionHash: sid,
      ipHash: `ip-${sid}`,
      input: { items: [{ variantId, qty: 1 }] },
      nowMs,
    });
    return createOrderFromHold(env.DB, {
      sessionHash: sid,
      input: {
        fullName: 'Anna Nowak',
        email: 'anna@example.pl',
        phone: '+48 600 111 222',
        shippingMethod: 'inpost_locker',
        shippingData: { lockerCode: 'WAW01A' },
      },
      paymentProvider: stripeProvider,
      siteUrl,
      nowMs,
    });
  }

  async function makeSignedReq(payload: object, valid = true) {
    const raw = JSON.stringify(payload);
    const sig = valid
      ? await signStripeBody(raw, webhookSecret, liveNowSec)
      : `t=${liveNowSec},v1=deadbeef`;
    return new Request(`${siteUrl}/api/v1/webhooks/payments`, {
      method: 'POST',
      headers: { 'Stripe-Signature': sig },
      body: raw,
    });
  }

  it('extends hold once on Stripe checkout creation and records retry sessions cleanly', async () => {
    await resetVariant('prod-mikolaj-crash:std-mag', 2);
    const created = await makeStripeOrder('m12-s1', 'prod-mikolaj-crash:std-mag');
    expect(created.payment.redirectUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    const hold1 = await env.DB.prepare(
      'SELECT expires_at, extended_at FROM reservations WHERE id = ?',
    )
      .bind(created.reservationId)
      .first<{ expires_at: number; extended_at: number | null }>();
    expect(hold1?.extended_at).toBe(liveNow);
    expect(hold1?.expires_at).toBe(liveNow + STRIPE_HOLD_EXTENSION_MS);

    // Retry with courier shipping later: must NOT extend hold a second time
    const retryNow = liveNow + 60_000;
    const retried = await createOrderFromHold(env.DB, {
      sessionHash: 'm12-s1',
      input: {
        fullName: 'Anna Nowak',
        email: 'anna@example.pl',
        phone: '+48 600 111 222',
        shippingMethod: 'courier',
        shippingData: { street: 'Prosta 1', postalCode: '00-001', city: 'Warszawa' },
      },
      paymentProvider: stripeProvider,
      siteUrl,
      nowMs: retryNow,
    });
    expect(retried.orderId).toBe(created.orderId);
    expect(retried.payment.providerRef).not.toBe(created.payment.providerRef);

    const hold2 = await env.DB.prepare(
      'SELECT expires_at, extended_at FROM reservations WHERE id = ?',
    )
      .bind(created.reservationId)
      .first<{ expires_at: number; extended_at: number | null }>();
    expect(hold2?.extended_at).toBe(liveNow);
    expect(hold2?.expires_at).toBe(hold1?.expires_at);

    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });

  it('handles valid/invalid sigs, unconfirmed claim, async P24, replay, out-of-order, and amount mismatch', async () => {
    await resetVariant('prod-mikolaj-crash:std-mag', 2);
    const created = await makeStripeOrder('m12-s2', 'prod-mikolaj-crash:std-mag');
    const csId = created.payment.providerRef;

    // Invalid signature rejected before DB write
    await expect(
      stripeProvider.parseWebhook(
        await makeSignedReq(
          { id: 'evt_bad', type: 'checkout.session.completed', data: { object: { id: csId } } },
          false,
        ),
      ),
    ).rejects.toThrow();

    // Unpaid async P24 completion ignored
    const unpaid = await stripeProvider.parseWebhook(
      await makeSignedReq({
        id: 'evt_p24_open',
        type: 'checkout.session.completed',
        data: {
          object: { id: csId, payment_status: 'unpaid', amount_total: created.summary.totalMinor },
        },
      }),
    );
    expect(unpaid).toBeNull();

    // Spoofed succeeded event while Stripe API still says unpaid -> unconfirmed
    const claimedPaid = await stripeProvider.parseWebhook(
      await makeSignedReq({
        id: 'evt_unconfirmed',
        type: 'checkout.session.async_payment_succeeded',
        data: { object: { id: csId, amount_total: created.summary.totalMinor } },
      }),
    );
    const unconfirmed = await processPaymentWebhookEvent(env.DB, {
      provider: 'stripe',
      event: claimedPaid!,
      paymentProvider: stripeProvider,
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + 1000,
    });
    expect(unconfirmed.outcome).toBe('unconfirmed');

    // Amount mismatch from authoritative Stripe API -> amount_mismatch + owner alert
    mockSessionState.set(csId, {
      payment_status: 'paid',
      status: 'complete',
      amount_total: created.summary.totalMinor - 100,
      payment_intent: 'pi_mismatch',
    });
    const mismatchEvt = await stripeProvider.parseWebhook(
      await makeSignedReq({
        id: 'evt_mismatch',
        type: 'checkout.session.async_payment_succeeded',
        data: { object: { id: csId, amount_total: created.summary.totalMinor } },
      }),
    );
    const mismatchRes = await processPaymentWebhookEvent(env.DB, {
      provider: 'stripe',
      event: mismatchEvt!,
      paymentProvider: stripeProvider,
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + 2000,
    });
    expect(mismatchRes.outcome).toBe('amount_mismatch');

    // Now Stripe API confirms exact paid amount -> order becomes paid
    mockSessionState.set(csId, {
      payment_status: 'paid',
      status: 'complete',
      amount_total: created.summary.totalMinor,
      payment_intent: 'pi_ok',
    });
    const okEvt = await stripeProvider.parseWebhook(
      await makeSignedReq({
        id: 'evt_ok_p24',
        type: 'checkout.session.async_payment_succeeded',
        data: {
          object: {
            id: csId,
            amount_total: created.summary.totalMinor,
            metadata: { order_id: created.orderId },
          },
        },
      }),
    );
    const okRes = await processPaymentWebhookEvent(env.DB, {
      provider: 'stripe',
      event: okEvt!,
      paymentProvider: stripeProvider,
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + 3000,
    });
    expect(okRes.outcome).toBe('paid');

    // Duplicate replay -> duplicate
    const dupRes = await processPaymentWebhookEvent(env.DB, {
      provider: 'stripe',
      event: okEvt!,
      paymentProvider: stripeProvider,
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + 4000,
    });
    expect(dupRes.outcome).toBe('duplicate');

    // Out-of-order async_payment_failed after paid -> ignored
    const failEvt = await stripeProvider.parseWebhook(
      await makeSignedReq({
        id: 'evt_late_fail',
        type: 'checkout.session.async_payment_failed',
        data: { object: { id: csId } },
      }),
    );
    const failRes = await processPaymentWebhookEvent(env.DB, {
      provider: 'stripe',
      event: failEvt!,
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + 5000,
    });
    expect(failRes.outcome).toBe('ignored');

    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });

  it('handles late payment with/without stock and both Stripe refund paths', async () => {
    await resetVariant('prod-mikolaj-crash:std-mag', 1);
    const lateOk = await makeStripeOrder('m12-s3', 'prod-mikolaj-crash:std-mag');
    await releaseExpiredHolds(env.DB, liveNow + STRIPE_HOLD_EXTENSION_MS + 1000);

    mockSessionState.set(lateOk.payment.providerRef, {
      payment_status: 'paid',
      status: 'complete',
      amount_total: lateOk.summary.totalMinor,
      payment_intent: 'pi_late_ok',
    });
    const reacq = await processPaymentWebhookEvent(env.DB, {
      provider: 'stripe',
      event: {
        eventId: 'evt_late_ok',
        type: 'payment.succeeded',
        providerRef: lateOk.payment.providerRef,
        amountMinor: lateOk.summary.totalMinor,
      },
      paymentProvider: stripeProvider,
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + STRIPE_HOLD_EXTENSION_MS + 2000,
    });
    expect(reacq.outcome).toBe('late_paid_reacquired');

    // Second order after stock is sold -> expires -> late payment -> refund_required -> charge.refunded
    await resetVariant('prod-renifer-crash:std-mag', 1);
    const lateNoStock = await makeStripeOrder('m12-s4', 'prod-renifer-crash:std-mag');
    await releaseExpiredHolds(env.DB, liveNow + STRIPE_HOLD_EXTENSION_MS + 1000);
    // Exhaust stock by another buyer
    await reserveStock(env.DB, {
      sessionHash: 'm12-steal',
      ipHash: 'ip-steal',
      input: { items: [{ variantId: 'prod-renifer-crash:std-mag', qty: 1 }] },
      nowMs: liveNow + STRIPE_HOLD_EXTENSION_MS + 1500,
    });

    mockSessionState.set(lateNoStock.payment.providerRef, {
      payment_status: 'paid',
      status: 'complete',
      amount_total: lateNoStock.summary.totalMinor,
      payment_intent: 'pi_late_ref',
    });
    const refReq = await processPaymentWebhookEvent(env.DB, {
      provider: 'stripe',
      event: {
        eventId: 'evt_late_ref',
        type: 'payment.succeeded',
        providerRef: lateNoStock.payment.providerRef,
        amountMinor: lateNoStock.summary.totalMinor,
      },
      paymentProvider: stripeProvider,
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + STRIPE_HOLD_EXTENSION_MS + 2000,
    });
    expect(refReq.outcome).toBe('refund_required');

    // Admin initiates Stripe refund via API
    const beforeCalls = refundCalls;
    const refunded = await markOrderRefunded(env.DB, {
      orderId: lateNoStock.orderId,
      siteUrl,
      actor: 'owner@pycshop.pl',
      paymentProvider: stripeProvider,
      nowMs: liveNow + STRIPE_HOLD_EXTENSION_MS + 3000,
    });
    expect(refunded.status).toBe('refunded');
    expect(refunded.refundRef).toMatch(/^re_test_w_/);
    expect(refundCalls).toBe(beforeCalls + 1);

    // Separate refund_required order resolved via Stripe charge.refunded webhook (metadata.order_id fallback)
    await resetVariant('prod-sanie-crash:std-mag', 1);
    const webhookRefOrder = await makeStripeOrder('m12-s5', 'prod-sanie-crash:std-mag');
    await env.DB.prepare("UPDATE orders SET status = 'refund_required' WHERE id = ?")
      .bind(webhookRefOrder.orderId)
      .run();
    const chargeRefundEvt = await stripeProvider.parseWebhook(
      await makeSignedReq({
        id: 'evt_charge_ref_1',
        type: 'charge.refunded',
        data: {
          object: {
            id: 'ch_test_1',
            payment_intent: 'pi_unindexed_99',
            amount_refunded: webhookRefOrder.summary.totalMinor,
            metadata: { order_id: webhookRefOrder.orderId },
          },
        },
      }),
    );
    const refHookRes = await processPaymentWebhookEvent(env.DB, {
      provider: 'stripe',
      event: chargeRefundEvt!,
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + STRIPE_HOLD_EXTENSION_MS + 4000,
    });
    expect(refHookRes.outcome).toBe('refunded');

    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });
});
