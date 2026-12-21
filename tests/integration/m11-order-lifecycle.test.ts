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
import { applyCatalogSyncToD1 } from '../../src/lib/domain/catalog-sync';
import {
  checkInventoryInvariants,
  releaseExpiredHolds,
  reserveStock,
} from '../../src/lib/domain/inventory';
import {
  cancelOrderByAdmin,
  createOrderFromHold,
  getPublicOrderByToken,
  markOrderDelivered,
  markOrderPacked,
  markOrderRefunded,
  markOrderShipped,
  processPaymentWebhookEvent,
} from '../../src/lib/domain/orders';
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

describe('M11 full order lifecycle scenarios on real workerd + D1', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const liveNow = Date.parse('2026-12-20T18:00:00Z');
  const siteUrl = 'https://pycshop-staging.krepiec15.workers.dev';
  const ownerEmail = 'owner@pycshop.pl';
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

  async function resetVariant(id: string, editionSize: number) {
    await env.DB.batch([
      env.DB.prepare("UPDATE reservations SET status = 'released' WHERE status = 'active'"),
      env.DB.prepare(
        'UPDATE variants SET edition_size = ?, stock_adjustment = 0, sold = 0, reserved = 0 WHERE id = ?',
      ).bind(editionSize, id),
    ]);
  }

  async function setupOrder(sid: string, variantId: string, nowMs = liveNow) {
    await reserveStock(env.DB, {
      sessionHash: sid,
      ipHash: `ip-${sid}`,
      input: { items: [{ variantId, qty: 1 }] },
      nowMs,
    });
    return createOrderFromHold(env.DB, {
      sessionHash: sid,
      input: {
        fullName: 'Jan Kowalski',
        email: 'jan@example.pl',
        phone: '+48 501 234 567',
        shippingMethod: 'inpost_locker',
        shippingData: { lockerCode: 'WAW01A' },
      },
      paymentProvider: provider,
      nowMs,
    });
  }

  it('1–3. happy path, duplicate webhook, out-of-order failure, and masked status view', async () => {
    await resetVariant('prod-mikolaj-crash:std-mag', 2);
    const created = await setupOrder('m11-s1', 'prod-mikolaj-crash:std-mag');
    expect(created.publicNumber).toMatch(/^PYC-\d{4}-\d{4}$/);

    const paid = await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event: {
        eventId: 'evt-happy-1',
        type: 'payment.succeeded',
        providerRef: created.payment.providerRef,
        amountMinor: created.summary.totalMinor,
      },
      siteUrl,
      ownerAlertEmail: ownerEmail,
      statusTokenForEmail: created.accessToken,
      nowMs: liveNow + 1000,
    });
    expect(paid.outcome).toBe('paid');

    // 2. Duplicate event is a no-op; confirmation email queued only once
    const dup = await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event: {
        eventId: 'evt-happy-1',
        type: 'payment.succeeded',
        providerRef: created.payment.providerRef,
        amountMinor: created.summary.totalMinor,
      },
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + 2000,
    });
    expect(dup.outcome).toBe('duplicate');

    // 3. Out-of-order payment.failed after paid is ignored
    const outOfOrder = await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event: {
        eventId: 'evt-late-fail-1',
        type: 'payment.failed',
        providerRef: created.payment.providerRef,
      },
      siteUrl,
      nowMs: liveNow + 3000,
    });
    expect(outOfOrder.outcome).toBe('ignored');

    // Pack -> ship -> deliver
    await markOrderPacked(env.DB, {
      orderId: created.orderId,
      actor: ownerEmail,
      nowMs: liveNow + 4000,
    });
    await markOrderShipped(env.DB, {
      orderId: created.orderId,
      trackingNumber: '6200001234567890',
      siteUrl,
      actor: ownerEmail,
      nowMs: liveNow + 5000,
    });
    await markOrderDelivered(env.DB, {
      orderId: created.orderId,
      actor: ownerEmail,
      nowMs: liveNow + 6000,
    });

    const view = await getPublicOrderByToken(env.DB, created.accessToken);
    expect(view?.status).toBe('delivered');
    expect(view?.maskedEmail).toBe('j***@example.pl');
    expect(view?.maskedPhone).toBe('*** *** 567');
    expect(view?.maskedName).toBe('Jan K.');
    expect(view?.shippingSummary).toBe('InPost Paczkomat WAW01A');
    expect(view?.trackingNumber).toBe('6200001234567890');

    const confCount = await env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM email_outbox WHERE dedupe_key = ?',
    )
      .bind(`order_confirmation:${created.orderId}`)
      .first<{ cnt: number }>();
    expect(confCount?.cnt).toBe(1);

    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });

  it('4. late payment WITH stock re-acquires stock (expired -> paid)', async () => {
    await resetVariant('prod-mikolaj-crash:std-okno', 1);
    const created = await setupOrder('m11-s4', 'prod-mikolaj-crash:std-okno');

    // Expire hold -> order transitions to expired atomically
    await releaseExpiredHolds(env.DB, liveNow + 15 * 60_000);
    const expiredRow = await env.DB.prepare('SELECT status FROM orders WHERE id = ?')
      .bind(created.orderId)
      .first<{ status: string }>();
    expect(expiredRow?.status).toBe('expired');

    const late = await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event: {
        eventId: 'evt-late-ok-4',
        type: 'payment.succeeded',
        providerRef: created.payment.providerRef,
        amountMinor: created.summary.totalMinor,
      },
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + 16 * 60_000,
    });
    expect(late.outcome).toBe('late_paid_reacquired');
    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });

  it('5. late payment WITHOUT stock moves to refund_required and alerts owner, then refunded', async () => {
    await resetVariant('prod-renifer-crash:std-mag', 1);
    const first = await setupOrder('m11-s5-a', 'prod-renifer-crash:std-mag');

    // Hold expires; second buyer grabs and pays for the last piece
    await releaseExpiredHolds(env.DB, liveNow + 15 * 60_000);
    const second = await setupOrder(
      'm11-s5-b',
      'prod-renifer-crash:std-mag',
      liveNow + 16 * 60_000,
    );
    const secondPaid = await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event: {
        eventId: 'evt-s5-b',
        type: 'payment.succeeded',
        providerRef: second.payment.providerRef,
        amountMinor: second.summary.totalMinor,
      },
      siteUrl,
      nowMs: liveNow + 17 * 60_000,
    });
    expect(secondPaid.outcome).toBe('paid');

    // First buyer's late payment arrives -> no stock left -> refund_required
    const firstLate = await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event: {
        eventId: 'evt-s5-a-late',
        type: 'payment.succeeded',
        providerRef: first.payment.providerRef,
        amountMinor: first.summary.totalMinor,
      },
      siteUrl,
      ownerAlertEmail: ownerEmail,
      nowMs: liveNow + 18 * 60_000,
    });
    expect(firstLate.outcome).toBe('refund_required');

    const alertRow = await env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM email_outbox WHERE dedupe_key = ?',
    )
      .bind(`owner_refund_required:${first.orderId}`)
      .first<{ cnt: number }>();
    expect(alertRow?.cnt).toBe(1);

    // Invariants stay OK because refund_required is excluded from I4
    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });

    await markOrderRefunded(env.DB, {
      orderId: first.orderId,
      siteUrl,
      actor: ownerEmail,
      nowMs: liveNow + 19 * 60_000,
    });
    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });

  it('6–7. cancel paid order WITH restock restores available; damaged WITHOUT restock decrements stock_adjustment', async () => {
    await resetVariant('prod-sanie-crash:std-mag', 2);

    const o1 = await setupOrder('m11-s6', 'prod-sanie-crash:std-mag');
    await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event: { eventId: 'evt-s6', type: 'payment.succeeded', providerRef: o1.payment.providerRef },
      siteUrl,
      nowMs: liveNow + 1000,
    });
    await cancelOrderByAdmin(env.DB, {
      orderId: o1.orderId,
      restock: true,
      reason: 'Zwrot przed wysyłką',
      siteUrl,
      actor: ownerEmail,
      nowMs: liveNow + 2000,
    });
    const afterRestock = await env.DB.prepare(
      "SELECT edition_size, stock_adjustment, sold, reserved FROM variants WHERE id = 'prod-sanie-crash:std-mag'",
    ).first<{ edition_size: number; stock_adjustment: number; sold: number; reserved: number }>();
    expect(afterRestock).toEqual({ edition_size: 2, stock_adjustment: 0, sold: 0, reserved: 0 });
    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });

    // Damaged item cancelled without restock: sold -= 1 AND stock_adjustment -= 1
    const o2 = await setupOrder('m11-s7', 'prod-sanie-crash:std-mag', liveNow + 3000);
    await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event: { eventId: 'evt-s7', type: 'payment.succeeded', providerRef: o2.payment.providerRef },
      siteUrl,
      nowMs: liveNow + 4000,
    });
    await cancelOrderByAdmin(env.DB, {
      orderId: o2.orderId,
      restock: false,
      reason: 'Uszkodzony podczas pakowania',
      siteUrl,
      actor: ownerEmail,
      nowMs: liveNow + 5000,
    });
    const afterDamaged = await env.DB.prepare(
      "SELECT edition_size, stock_adjustment, sold, reserved FROM variants WHERE id = 'prod-sanie-crash:std-mag'",
    ).first<{ edition_size: number; stock_adjustment: number; sold: number; reserved: number }>();
    expect(afterDamaged).toEqual({ edition_size: 2, stock_adjustment: -1, sold: 0, reserved: 0 });
    expect(await checkInventoryInvariants(env.DB)).toEqual({ ok: true, violations: [] });
  });

  it('8. nightly 03:00 UTC reconcile cron succeeds cleanly and flags invariant drift', async () => {
    const threeAmUtc = Date.parse('2026-12-21T03:00:00Z');
    const clean = await runScheduled({ cron: '* * * * *', scheduledTime: threeAmUtc }, env);
    expect(clean.reconcileOk).toBe(true);
    expect(clean.reconcileViolations).toEqual([]);

    // Inject mismatch and confirm reconcile detects it cleanly
    await env.DB.prepare("UPDATE variants SET sold = 1 WHERE id = 'prod-prezent-crash:nieb'").run();
    const drift = await runScheduled({ cron: '* * * * *', scheduledTime: threeAmUtc }, env);
    expect(drift.reconcileOk).toBe(false);
    expect(drift.reconcileViolations?.some((v) => v.includes('I4'))).toBe(true);

    // Restore so DB stays invariant-clean
    await env.DB.prepare("UPDATE variants SET sold = 0 WHERE id = 'prod-prezent-crash:nieb'").run();
  });
});
