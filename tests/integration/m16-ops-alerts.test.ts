import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import payloadHashMigrationSql from '../../migrations/0002_reservation_payload_hash.sql?raw';
import waitlistTokensMigrationSql from '../../migrations/0003_waitlist_tokens.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import orderConsentMigrationSql from '../../migrations/0005_order_consent_version.sql?raw';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import { applyCatalogSyncToD1 } from '../../src/lib/domain/catalog-sync';
import { DAY_MS, LEGAL_CONSENT_VERSION } from '../../src/lib/domain/legal';
import { evaluateFreeTierUsage, evaluateHoldExpiryRate } from '../../src/lib/domain/ops-alerts';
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

describe('M16 operational alerts & scheduled cron monitoring on workerd + D1', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  // Monday 2026-12-21T03:00:00Z
  const monday0300 = Date.parse('2026-12-21T03:00:00Z');

  beforeAll(async () => {
    const stmts = [
      ...splitSql(initialMigrationSql),
      ...splitSql(payloadHashMigrationSql),
      ...splitSql(waitlistTokensMigrationSql),
      ...splitSql(parcelSizeXsMigrationSql),
      ...splitSql(orderConsentMigrationSql),
    ];
    await env.DB.batch(stmts.map((s) => env.DB.prepare(s)));
    await applyCatalogSyncToD1(env.DB, catalog, { nowMs: monday0300 - 3_600_000 });
  });

  it('triggers hold-expiry alert only when >= 10 holds in last 60m and >= 70% expired', async () => {
    // 5 expired (< 10 sample) -> should NOT trigger
    await env.DB.batch(
      Array.from({ length: 5 }, (_, i) =>
        env.DB.prepare(
          `INSERT INTO reservations (id, session_hash, status, created_at, expires_at)
           VALUES (?, ?, 'expired', ?, ?)`,
        ).bind(`m16-r-${i}`, `sid-${i}`, monday0300 - 20 * 60_000, monday0300 - 10 * 60_000),
      ),
    );
    const small = await evaluateHoldExpiryRate(env.DB, monday0300);
    expect(small.total).toBe(5);
    expect(small.triggered).toBe(false);

    // Add 3 expired + 2 converted -> 8/10 = 80% expired -> MUST trigger
    await env.DB.batch([
      ...Array.from({ length: 3 }, (_, i) =>
        env.DB.prepare(
          `INSERT INTO reservations (id, session_hash, status, created_at, expires_at)
           VALUES (?, ?, 'expired', ?, ?)`,
        ).bind(`m16-re-${i}`, `side-${i}`, monday0300 - 15 * 60_000, monday0300 - 5 * 60_000),
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        env.DB.prepare(
          `INSERT INTO reservations (id, session_hash, status, created_at, expires_at)
           VALUES (?, ?, 'converted', ?, ?)`,
        ).bind(`m16-rc-${i}`, `sidc-${i}`, monday0300 - 15 * 60_000, monday0300 - 5 * 60_000),
      ),
    ]);

    const high = await evaluateHoldExpiryRate(env.DB, monday0300);
    expect(high.total).toBe(10);
    expect(high.expired).toBe(8);
    expect(high.triggered).toBe(true);
  });

  it('triggers free-tier usage alert at >= 70% of Resend cap and fires deduplicated alerts via runScheduled', async () => {
    // Seed 72 confirmed waitlist subscribers (>= 70% of 100/day)
    await env.DB.batch(
      Array.from({ length: 72 }, (_, i) =>
        env.DB.prepare(
          `INSERT INTO waitlist_subscribers (id, email_normalized, status, created_at, confirmed_at, consent_version)
           VALUES (?, ?, 'confirmed', ?, ?, ?)`,
        ).bind(
          `m16-wl-${i}`,
          `wl${i}@example.pl`,
          monday0300 - DAY_MS,
          monday0300 - 1000,
          LEGAL_CONSENT_VERSION,
        ),
      ),
    );

    const usage = await evaluateFreeTierUsage(env.DB, monday0300);
    expect(usage.confirmedWaitlist).toBe(72);
    expect(usage.triggered).toBe(true);
    expect(usage.warnings.length).toBeGreaterThanOrEqual(1);

    const cronRes = await runScheduled({ cron: '* * * * *', scheduledTime: monday0300 }, {
      ...env,
      ENVIRONMENT: 'local',
      OWNER_ALERT_EMAIL: 'owner@pycshop.pl',
    } as unknown as Cloudflare.Env);
    expect(cronRes.holdExpiryAlert).toBe(true);
    expect(cronRes.usageAlert).toBe(true);
    expect(cronRes.ok).toBe(true);

    // Repeat same minute -> dedupe_key prevents duplicate owner_alert emails
    await runScheduled({ cron: '* * * * *', scheduledTime: monday0300 }, {
      ...env,
      ENVIRONMENT: 'local',
      OWNER_ALERT_EMAIL: 'owner@pycshop.pl',
    } as unknown as Cloudflare.Env);

    const alerts = await env.DB.prepare(
      "SELECT dedupe_key FROM email_outbox WHERE kind = 'owner_alert' ORDER BY dedupe_key",
    ).all<{ dedupe_key: string }>();
    const keys = alerts.results.map((r) => r.dedupe_key);
    expect(keys.filter((k) => k.startsWith('hold_expiry_spike:'))).toHaveLength(1);
    expect(keys.filter((k) => k.startsWith('free_tier_usage:'))).toHaveLength(1);
  });
});
