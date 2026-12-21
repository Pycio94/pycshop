import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import payloadHashMigrationSql from '../../migrations/0002_reservation_payload_hash.sql?raw';
import waitlistTokensMigrationSql from '../../migrations/0003_waitlist_tokens.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import {
  clearCapturedLocalEmails,
  getCapturedLocalEmails,
  LocalEmailProvider,
} from '../../src/lib/adapters/email/local';
import type { EmailProvider } from '../../src/lib/adapters/email/types';
import {
  enqueueEmail,
  OUTBOX_BACKOFF_MS,
  processEmailOutbox,
} from '../../src/lib/domain/email-outbox';
import {
  cleanupStalePendingSubscribers,
  CONFIRM_TOKEN_TTL_MS,
  confirmWaitlistSubscription,
  createUnsubscribeToken,
  enqueueScheduledDropAlerts,
  PENDING_CLEANUP_TTL_MS,
  subscribeWaitlist,
  unsubscribeWaitlistSubscription,
} from '../../src/lib/domain/waitlist';

function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

describe('M9 waitlist & email_outbox on real workerd + D1', () => {
  const secret = 'm9-integration-hmac-secret';
  const siteUrl = 'https://pycshop-staging.krepiec15.workers.dev';
  const baseNow = Date.parse('2026-12-20T18:00:00Z');

  beforeAll(async () => {
    const stmts = [
      ...splitSql(initialMigrationSql),
      ...splitSql(payloadHashMigrationSql),
      ...splitSql(waitlistTokensMigrationSql),
      ...splitSql(parcelSizeXsMigrationSql),
    ];
    await env.DB.batch(stmts.map((s) => env.DB.prepare(s)));
  });

  it('handles uniform signup, 10-minute dedupe throttle, button confirm, and unsubscribe', async () => {
    clearCapturedLocalEmails();

    // New subscriber
    const r1 = await subscribeWaitlist(env.DB, {
      email: 'Jan.Nowak@Example.PL ',
      source: 'home',
      siteUrl,
      unsubscribeSecret: secret,
      nowMs: baseNow,
    });
    expect(r1).toEqual({ accepted: true });

    // Repeat signup within 10 minutes -> uniform response & deduped outbox row
    const r2 = await subscribeWaitlist(env.DB, {
      email: 'jan.nowak@example.pl',
      source: 'home',
      siteUrl,
      unsubscribeSecret: secret,
      nowMs: baseNow + 60_000,
    });
    expect(r2).toEqual({ accepted: true });

    const outboxCount = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM email_outbox WHERE to_email = 'jan.nowak@example.pl' AND kind = 'waitlist_confirm'",
    ).first<{ cnt: number }>();
    expect(outboxCount?.cnt).toBe(1);

    // Send confirmation email via LocalEmailProvider to extract confirm token
    const proc = await processEmailOutbox(env.DB, {
      provider: new LocalEmailProvider(),
      from: 'pycshop <noreply@pycshop.local>',
      environment: 'local',
      nowMs: baseNow + 60_000,
    });
    expect(proc.sent).toBe(1);

    const captured = getCapturedLocalEmails()[0];
    const urlMatch = captured.message.text.match(/token=([A-Za-z0-9_-]+)/);
    expect(urlMatch).toBeTruthy();
    const confirmToken = urlMatch![1];

    // Confirm fails after TTL expires
    await expect(
      confirmWaitlistSubscription(env.DB, {
        token: confirmToken,
        nowMs: baseNow + CONFIRM_TOKEN_TTL_MS + 10_000,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // Valid confirm transitions to confirmed
    const confirmed = await confirmWaitlistSubscription(env.DB, {
      token: confirmToken,
      nowMs: baseNow + 120_000,
    });
    expect(confirmed).toEqual({ ok: true, status: 'confirmed' });

    // Already confirmed signup returns uniform response without queueing a new email
    const r3 = await subscribeWaitlist(env.DB, {
      email: 'jan.nowak@example.pl',
      siteUrl,
      unsubscribeSecret: secret,
      nowMs: baseNow + 20 * 60_000,
    });
    expect(r3).toEqual({ accepted: true });

    const sub = await env.DB.prepare(
      "SELECT id, status FROM waitlist_subscribers WHERE email_normalized = 'jan.nowak@example.pl'",
    ).first<{ id: string; status: string }>();
    expect(sub?.status).toBe('confirmed');

    // Unsubscribe with valid HMAC token
    const unsubToken = await createUnsubscribeToken(secret, sub!.id);
    const unsub = await unsubscribeWaitlistSubscription(env.DB, {
      token: unsubToken,
      unsubscribeSecret: secret,
      nowMs: baseNow + 25 * 60_000,
    });
    expect(unsub).toEqual({ ok: true, status: 'unsubscribed' });

    await expect(
      unsubscribeWaitlistSubscription(env.DB, {
        token: 'invalid-token-value-1234',
        unsubscribeSecret: secret,
        nowMs: baseNow + 25 * 60_000,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('retries with 1m -> 5m -> 30m backoff, dead-letters on 4th failure, and fires secondary alert', async () => {
    await enqueueEmail(env.DB, {
      kind: 'owner_alert',
      toEmail: 'owner@example.pl',
      payload: { title: 'Test', message: 'Retry test' },
      dedupeKey: 'test-retry-dead-letter',
      nowMs: baseNow,
    });

    const failingProvider: EmailProvider = {
      name: 'failing-mock',
      send: async () => ({
        ok: false,
        provider: 'failing-mock',
        error: 'HTTP 503',
        retryable: true,
      }),
      sendBatch: async (msgs) =>
        msgs.map(() => ({
          ok: false,
          provider: 'failing-mock',
          error: 'HTTP 503',
          retryable: true,
        })),
    };

    const alertFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('ok', { status: 200 }));

    // Attempt 1 -> pending +1m
    const a1 = await processEmailOutbox(env.DB, {
      provider: failingProvider,
      from: 'pycshop <noreply@pycshop.local>',
      environment: 'staging',
      ownerAlertWebhookUrl: 'https://alerts.example.com/hook',
      alertFetchImpl: alertFetch,
      nowMs: baseNow,
    });
    expect(a1.retried).toBe(1);
    expect(alertFetch).not.toHaveBeenCalled();

    // Attempt 2 (+1m) -> pending +5m
    const a2 = await processEmailOutbox(env.DB, {
      provider: failingProvider,
      from: 'pycshop <noreply@pycshop.local>',
      environment: 'staging',
      ownerAlertWebhookUrl: 'https://alerts.example.com/hook',
      alertFetchImpl: alertFetch,
      nowMs: baseNow + OUTBOX_BACKOFF_MS[0],
    });
    expect(a2.retried).toBe(1);

    // Attempt 3 (+5m) -> pending +30m
    const t3 = baseNow + OUTBOX_BACKOFF_MS[0] + OUTBOX_BACKOFF_MS[1];
    const a3 = await processEmailOutbox(env.DB, {
      provider: failingProvider,
      from: 'pycshop <noreply@pycshop.local>',
      environment: 'staging',
      ownerAlertWebhookUrl: 'https://alerts.example.com/hook',
      alertFetchImpl: alertFetch,
      nowMs: t3,
    });
    expect(a3.retried).toBe(1);

    // Attempt 4 (+30m) -> dead_letter + secondary alert POST
    const t4 = t3 + OUTBOX_BACKOFF_MS[2];
    const a4 = await processEmailOutbox(env.DB, {
      provider: failingProvider,
      from: 'pycshop <noreply@pycshop.local>',
      environment: 'staging',
      ownerAlertWebhookUrl: 'https://alerts.example.com/hook',
      alertFetchImpl: alertFetch,
      nowMs: t4,
    });
    expect(a4.deadLettered).toBe(1);
    expect(alertFetch).toHaveBeenCalledTimes(1);

    const row = await env.DB.prepare(
      "SELECT status, attempts FROM email_outbox WHERE dedupe_key = 'test-retry-dead-letter'",
    ).first<{ status: string; attempts: number }>();
    expect(row).toEqual({ status: 'dead_letter', attempts: 4 });
  });

  it('queues scheduled drop_alert once for confirmed subscribers and cleans stale pending rows', async () => {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO drops (id, slug, title, opens_at, closes_at, announce_at, max_items_per_order, hold_minutes, catalog_version, synced_at, sales_enabled)
         VALUES ('drop-alert-test', 'drop-alert-test', 'Drop Alert Test', ?, ?, ?, 3, 10, 1, ?, 1)`,
      ).bind(baseNow, baseNow + 3_600_000, baseNow - 1000, baseNow - 10_000),
      env.DB.prepare(
        `INSERT INTO waitlist_subscribers (id, email_normalized, status, created_at, confirmed_at)
         VALUES ('sub-confirmed-1', 'conf@example.pl', 'confirmed', ?, ?)`,
      ).bind(baseNow - 10_000, baseNow - 5000),
      env.DB.prepare(
        `INSERT INTO waitlist_subscribers (id, email_normalized, status, created_at)
         VALUES ('sub-pending-old', 'old@example.pl', 'pending', ?)`,
      ).bind(baseNow - PENDING_CLEANUP_TTL_MS - 1000),
    ]);

    const first = await enqueueScheduledDropAlerts(env.DB, {
      siteUrl,
      unsubscribeSecret: secret,
      nowMs: baseNow,
    });
    expect(first).toEqual({ dropsAnnounced: 1, alertsQueued: 1 });

    // Second run is a no-op (announced_at already set)
    const second = await enqueueScheduledDropAlerts(env.DB, {
      siteUrl,
      unsubscribeSecret: secret,
      nowMs: baseNow + 60_000,
    });
    expect(second).toEqual({ dropsAnnounced: 0, alertsQueued: 0 });

    const cleaned = await cleanupStalePendingSubscribers(env.DB, baseNow);
    expect(cleaned.deletedCount).toBe(1);
  });
});
