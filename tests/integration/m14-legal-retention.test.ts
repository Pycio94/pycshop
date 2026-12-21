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
import { checkInventoryInvariants, reserveStock } from '../../src/lib/domain/inventory';
import {
  ANONYMIZED_EMAIL,
  ANONYMIZED_NAME,
  ANONYMIZED_PHONE,
  DAY_MS,
  LEGAL_CONSENT_VERSION,
  RETENTION_DAYS,
  runDataRetentionCleanup,
} from '../../src/lib/domain/legal';
import { createOrderFromHold, processPaymentWebhookEvent } from '../../src/lib/domain/orders';
import { subscribeWaitlist } from '../../src/lib/domain/waitlist';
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

describe('M14 consent recording and automated retention cleanup on workerd + D1', () => {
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

  it('persists LEGAL_CONSENT_VERSION on orders, audit_log, and waitlist_subscribers', async () => {
    await reserveStock(env.DB, {
      sessionHash: 'm14-consent-sid',
      ipHash: 'm14-ip',
      input: { items: [{ variantId: 'prod-prezent-crash:czerw', qty: 1 }] },
      nowMs: liveNow,
    });

    const order = await createOrderFromHold(env.DB, {
      sessionHash: 'm14-consent-sid',
      input: {
        fullName: 'Jan Legalny',
        email: 'jan.legal@example.pl',
        phone: '+48501234567',
        shippingMethod: 'inpost_locker',
        shippingData: { lockerCode: 'WAW01A' },
      },
      paymentProvider: provider,
      nowMs: liveNow,
    });

    const row = await env.DB.prepare('SELECT consent_version FROM orders WHERE id = ?')
      .bind(order.orderId)
      .first<{ consent_version: string }>();
    expect(row?.consent_version).toBe(LEGAL_CONSENT_VERSION);

    const auditRow = await env.DB.prepare(
      "SELECT after FROM audit_log WHERE entity_id = ? AND action = 'order.created' LIMIT 1",
    )
      .bind(order.orderId)
      .first<{ after: string }>();
    expect(JSON.parse(auditRow?.after ?? '{}').consentVersion).toBe(LEGAL_CONSENT_VERSION);

    await subscribeWaitlist(env.DB, {
      email: 'lista@example.pl',
      siteUrl: 'https://pycshop-staging.krepiec15.workers.dev',
      unsubscribeSecret: 'm14-unsub-secret-value',
      nowMs: liveNow,
    });

    const sub = await env.DB.prepare(
      "SELECT consent_version FROM waitlist_subscribers WHERE email_normalized = 'lista@example.pl'",
    ).first<{ consent_version: string }>();
    expect(sub?.consent_version).toBe(LEGAL_CONSENT_VERSION);
  });

  it('anonymizes >6y terminal orders without breaking I1-I4 and purges expired retention rows', async () => {
    const cleanupNow = liveNow + 10 * 365 * DAY_MS;
    const oldOrderTs = cleanupNow - (RETENTION_DAYS.orderPiiAnonymize + 10) * DAY_MS;
    const freshOrderTs = cleanupNow - 30 * DAY_MS;

    // Reset clean for deterministic retention assertions
    await env.DB.batch([
      env.DB.prepare('DELETE FROM payment_events'),
      env.DB.prepare('DELETE FROM payments'),
      env.DB.prepare('DELETE FROM order_items'),
      env.DB.prepare('DELETE FROM orders'),
      env.DB.prepare('DELETE FROM reservation_items'),
      env.DB.prepare('DELETE FROM reservations'),
      env.DB.prepare('DELETE FROM email_outbox'),
      env.DB.prepare('DELETE FROM waitlist_subscribers'),
      env.DB.prepare('DELETE FROM audit_log'),
      env.DB.prepare('UPDATE variants SET stock_adjustment = 0, sold = 0, reserved = 0'),
    ]);

    // 1. Create and pay a real order, then backdate it > 6 years and mark 'delivered'
    await reserveStock(env.DB, {
      sessionHash: 'm14-old-sid',
      ipHash: 'm14-ip-old',
      input: { items: [{ variantId: 'prod-prezent-crash:czerw', qty: 1 }] },
      nowMs: liveNow,
    });
    const oldOrder = await createOrderFromHold(env.DB, {
      sessionHash: 'm14-old-sid',
      input: {
        fullName: 'Stary Klient',
        email: 'old.buyer@example.pl',
        phone: '+48500111222',
        shippingMethod: 'inpost_locker',
        shippingData: { lockerCode: 'WAW01A' },
      },
      paymentProvider: provider,
      nowMs: liveNow,
    });
    await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event: {
        eventId: 'evt-m14-old-paid',
        type: 'payment.succeeded',
        providerRef: oldOrder.payment.providerRef,
        amountMinor: oldOrder.summary.totalMinor,
        currency: 'PLN',
      },
      siteUrl: 'https://pycshop-staging.krepiec15.workers.dev',
      nowMs: liveNow,
    });
    await env.DB.batch([
      env.DB.prepare("UPDATE orders SET status = 'delivered', created_at = ? WHERE id = ?").bind(
        oldOrderTs,
        oldOrder.orderId,
      ),
      env.DB.prepare('UPDATE reservations SET created_at = ? WHERE id = ?').bind(
        cleanupNow - 60 * DAY_MS,
        oldOrder.reservationId,
      ),
      env.DB.prepare('DELETE FROM payment_events'),
      env.DB.prepare('DELETE FROM audit_log'),
    ]);

    // 2. Fresh delivered order (< 6y) must NOT be anonymized
    await env.DB.prepare(
      `INSERT INTO reservations (id, session_hash, status, created_at, expires_at)
       VALUES ('res-fresh-linked', 'sid-fresh', 'converted', ?, ?)`,
    )
      .bind(freshOrderTs, freshOrderTs + 600_000)
      .run();
    await env.DB.prepare(
      `INSERT INTO orders
         (id, public_number, status, reservation_id, email, full_name, phone, shipping_method, shipping_data,
          subtotal_minor, shipping_minor, total_minor, currency, access_token_hash, created_at, consent_version)
       VALUES
         ('ord-fresh', 'PYC-2026-9991', 'delivered', 'res-fresh-linked', 'fresh@example.pl', 'Nowy Klient',
          '+48500333444', 'inpost_locker', '{"lockerCode":"KRA12M"}', 2900, 1199, 4099, 'PLN', 'hash-fresh', ?, ?)`,
    )
      .bind(freshOrderTs, LEGAL_CONSENT_VERSION)
      .run();

    // 3. Unreferenced old expired reservation (should delete) vs linked expired reservation (must stay)
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO reservations (id, session_hash, status, created_at, expires_at)
         VALUES ('res-unref-old', 'sid-unref', 'expired', ?, ?)`,
      ).bind(cleanupNow - 45 * DAY_MS, cleanupNow - 44 * DAY_MS),
      env.DB.prepare(
        `INSERT INTO reservation_items (reservation_id, variant_id, qty, unit_price_minor)
         VALUES ('res-unref-old', 'prod-prezent-crash:czerw', 1, 2900)`,
      ),
      env.DB.prepare(
        `INSERT INTO reservations (id, session_hash, status, created_at, expires_at)
         VALUES ('res-linked-expired', 'sid-linked-exp', 'expired', ?, ?)`,
      ).bind(cleanupNow - 45 * DAY_MS, cleanupNow - 44 * DAY_MS),
      env.DB.prepare(
        `INSERT INTO orders
           (id, public_number, status, reservation_id, email, full_name, phone, shipping_method, shipping_data,
            subtotal_minor, shipping_minor, total_minor, currency, access_token_hash, created_at, consent_version)
         VALUES
           ('ord-linked-exp', 'PYC-2026-9992', 'expired', 'res-linked-expired', 'keep@example.pl', 'Linked Klient',
            '+48500555666', 'inpost_locker', '{"lockerCode":"WAW01A"}', 2900, 1199, 4099, 'PLN', 'hash-keep', ?, ?)`,
      ).bind(freshOrderTs, LEGAL_CONSENT_VERSION),
    ]);

    // 4. Outbox, waitlist, payment_events, audit_log rows
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO email_outbox (id, kind, to_email, payload, status, attempts, next_attempt_at, dedupe_key, created_at)
         VALUES
           ('out-sent-old', 'order_confirmation', 'a@b.pl', '{}', 'sent', 1, 0, 'dk-sent-old', ?),
           ('out-dead-old', 'order_confirmation', 'a@b.pl', '{}', 'dead_letter', 5, 0, 'dk-dead-old', ?),
           ('out-dead-fresh', 'order_confirmation', 'a@b.pl', '{}', 'dead_letter', 5, 0, 'dk-dead-fresh', ?)`,
      ).bind(cleanupNow - 35 * DAY_MS, cleanupNow - 100 * DAY_MS, cleanupNow - 40 * DAY_MS),
      env.DB.prepare(
        `INSERT INTO waitlist_subscribers (id, email_normalized, status, created_at, unsubscribed_at, consent_version)
         VALUES
           ('wl-unsub-old', 'unsub-old@example.pl', 'unsubscribed', ?, ?, ?),
           ('wl-confirmed', 'stay@example.pl', 'confirmed', ?, NULL, ?)`,
      ).bind(
        cleanupNow - 60 * DAY_MS,
        cleanupNow - 35 * DAY_MS,
        LEGAL_CONSENT_VERSION,
        cleanupNow - 400 * DAY_MS,
        LEGAL_CONSENT_VERSION,
      ),
      env.DB.prepare(
        `INSERT INTO payment_events (provider, event_id, type, received_at)
         VALUES ('stripe', 'evt-old', 'payment.succeeded', ?), ('stripe', 'evt-fresh', 'payment.succeeded', ?)`,
      ).bind(cleanupNow - 200 * DAY_MS, cleanupNow - 30 * DAY_MS),
      env.DB.prepare(
        `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id)
         VALUES ('aud-old', ?, 'system', 'test', 'order', 'x'), ('aud-fresh', ?, 'system', 'test', 'order', 'y')`,
      ).bind(cleanupNow - 800 * DAY_MS, cleanupNow - 100 * DAY_MS),
    ]);

    const result = await runDataRetentionCleanup(env.DB, cleanupNow);
    expect(result).toEqual({
      ordersAnonymized: 1,
      reservationsDeleted: 1,
      outboxDeleted: 2,
      unsubscribedDeleted: 1,
      paymentEventsDeleted: 1,
      auditDeleted: 1,
    });

    // Old delivered order PII anonymized, items preserved
    const anonOrder = await env.DB.prepare(
      'SELECT email, full_name, phone, shipping_data, status FROM orders WHERE id = ?',
    )
      .bind(oldOrder.orderId)
      .first<{
        email: string;
        full_name: string;
        phone: string;
        shipping_data: string;
        status: string;
      }>();
    expect(anonOrder).toEqual({
      email: ANONYMIZED_EMAIL,
      full_name: ANONYMIZED_NAME,
      phone: ANONYMIZED_PHONE,
      shipping_data: '{}',
      status: 'delivered',
    });

    const freshOrder = await env.DB.prepare('SELECT email FROM orders WHERE id = ?')
      .bind('ord-fresh')
      .first<{ email: string }>();
    expect(freshOrder?.email).toBe('fresh@example.pl');

    // Linked expired reservation preserved; unreferenced deleted
    const resIds = await env.DB.prepare('SELECT id FROM reservations ORDER BY id').all<{
      id: string;
    }>();
    expect(resIds.results.map((r) => r.id)).not.toContain('res-unref-old');
    expect(resIds.results.map((r) => r.id)).toContain('res-linked-expired');

    // Confirmed waitlist & fresh dead-letter remain
    const wl = await env.DB.prepare('SELECT id FROM waitlist_subscribers').all<{ id: string }>();
    expect(wl.results.map((r) => r.id)).toEqual(['wl-confirmed']);
    const outbox = await env.DB.prepare('SELECT id FROM email_outbox').all<{ id: string }>();
    const outboxIds = outbox.results.map((r) => r.id);
    expect(outboxIds).toContain('out-dead-fresh');
    expect(outboxIds).not.toContain('out-sent-old');
    expect(outboxIds).not.toContain('out-dead-old');

    // I1-I4 invariants still hold (order_items preserved on anonymized order)
    const report = await checkInventoryInvariants(env.DB);
    expect(report.ok).toBe(true);
    expect(report.violations).toEqual([]);

    // Daily 03:00 UTC scheduled cron invokes retention cleanup cleanly
    const scheduledTime = Date.parse('2036-12-25T03:00:00Z');
    const cronResult = await runScheduled({ cron: '* * * * *', scheduledTime }, {
      ...env,
      ENVIRONMENT: 'local',
    } as unknown as Cloudflare.Env);
    expect(cronResult.retention).toBeDefined();
    expect(cronResult.ok).toBe(true);
  });
});
