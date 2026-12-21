import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import payloadHashMigrationSql from '../../migrations/0002_reservation_payload_hash.sql?raw';
import waitlistTokensMigrationSql from '../../migrations/0003_waitlist_tokens.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import orderConsentMigrationSql from '../../migrations/0005_order_consent_version.sql?raw';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import {
  closeDropEarly,
  exportWaitlistCsv,
  getAdminDashboardData,
  listAdminStock,
  listAuditLog,
  toggleDropSalesEnabled,
  triggerDropAlertNow,
} from '../../src/lib/domain/admin';
import { applyCatalogSyncToD1 } from '../../src/lib/domain/catalog-sync';
import { adjustVariantStock } from '../../src/lib/domain/inventory';

function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

describe('M10 admin operations & audit logging on real workerd + D1', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const liveNow = Date.parse('2026-12-20T18:00:00Z');
  const actor = 'owner@pycshop.pl';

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

  it('audits drop kill switch, early close, stock adjustments, CSV export, and drop alert trigger', async () => {
    // Seed 80 confirmed waitlist subscribers to verify 80% daily cap warning
    const insertSubs = Array.from({ length: 80 }, (_, i) =>
      env.DB.prepare(
        `INSERT INTO waitlist_subscribers (id, email_normalized, status, created_at, confirmed_at, consent_version, source)
         VALUES (?, ?, 'confirmed', ?, ?, 'v1-draft-m9', 'home')`,
      ).bind(`sub-${i}`, `user${i}@example.pl`, liveNow - 10_000, liveNow - 5000),
    );
    await env.DB.batch(insertSubs);

    const dashboard = await getAdminDashboardData(env.DB, liveNow);
    expect(dashboard.waitlist.confirmed).toBe(80);
    expect(dashboard.waitlist.capWarning).toBe(true);
    expect(dashboard.currentDrop?.id).toBe('drop-01-swiateczny-crash');

    // Toggle sales kill switch off -> on
    await toggleDropSalesEnabled(env.DB, {
      dropId: 'drop-01-swiateczny-crash',
      salesEnabled: false,
      actor,
      nowMs: liveNow,
    });
    const stockAfterPause = await listAdminStock(env.DB, liveNow);
    expect(
      stockAfterPause.drops.find((d) => d.id === 'drop-01-swiateczny-crash')?.salesEnabled,
    ).toBe(false);

    // Adjust stock (valid +1, invalid below sold+reserved)
    const adj = await adjustVariantStock(env.DB, {
      variantId: 'prod-mikolaj-crash:std-mag',
      delta: 1,
      reason: 'Dodatkowy wydruk',
      actor,
      nowMs: liveNow + 1000,
    });
    expect(adj.stockAdjustment).toBe(1);

    await expect(
      adjustVariantStock(env.DB, {
        variantId: 'prod-mikolaj-crash:std-mag',
        delta: -99,
        reason: 'Za mało',
        actor,
        nowMs: liveNow + 2000,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    // Export CSV (audited)
    const csv = await exportWaitlistCsv(env.DB, { actor, nowMs: liveNow + 3000 });
    expect(csv).toContain('id,email,status,created_at,confirmed_at,source,consent_version');
    expect(csv).toContain('user0@example.pl');

    // Trigger drop alert now (audited)
    const alertRes = await triggerDropAlertNow(env.DB, {
      dropId: 'drop-01-swiateczny-crash',
      siteUrl: 'https://pycshop-staging.krepiec15.workers.dev',
      unsubscribeSecret: 'm10-test-secret',
      actor,
      nowMs: liveNow + 4000,
    });
    expect(alertRes.alertsQueued).toBe(80);

    // Close drop early (audited)
    await closeDropEarly(env.DB, {
      dropId: 'drop-01-swiateczny-crash',
      reason: 'Wszystko wyprzedane ręcznie',
      actor,
      nowMs: liveNow + 5000,
    });

    const audit = await listAuditLog(env.DB, { limit: 20 });
    const actions = audit.map((r) => r.action);
    expect(actions).toContain('drop.sales_toggled');
    expect(actions).toContain('variant.stock_adjustment');
    expect(actions).toContain('waitlist.csv_exported');
    expect(actions).toContain('waitlist.drop_alert_triggered');
    expect(actions).toContain('drop.closed_early');
    expect(audit.every((r) => r.after !== null)).toBe(true);
  });
});
