import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import { applyCatalogSyncToD1, CatalogFreezeError } from '../../src/lib/domain/catalog-sync';

function splitSqlStatements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((stmt) => stmt.trim())
    .filter((stmt) => stmt.length > 0);
}

describe('M5 D1 schema, migrations, CHECK constraints, and catalog sync', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const beforeOpenMs = Date.parse('2026-12-20T16:00:00Z');
  const afterOpenMs = Date.parse('2026-12-20T18:00:00Z');

  beforeAll(async () => {
    const statements = [
      ...splitSqlStatements(initialMigrationSql),
      ...splitSqlStatements(parcelSizeXsMigrationSql),
    ];
    await env.DB.batch(statements.map((stmt) => env.DB.prepare(stmt)));
  });

  it('creates all 13 tables and initializes the order_number counter', async () => {
    const tablesRes = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    ).all<{ name: string }>();
    const names = tablesRes.results.map((r) => r.name);

    for (const expected of [
      'audit_log',
      'counters',
      'drops',
      'email_outbox',
      'order_items',
      'orders',
      'payment_events',
      'payments',
      'products',
      'reservation_items',
      'reservations',
      'variants',
      'waitlist_subscribers',
    ]) {
      expect(names).toContain(expected);
    }

    const counter = await env.DB.prepare(
      "SELECT value FROM counters WHERE name = 'order_number'",
    ).first<{ value: number }>();
    expect(counter?.value).toBe(0);
  });

  it('syncs catalog idempotently and never overwrites runtime or admin columns', async () => {
    const first = await applyCatalogSyncToD1(env.DB, catalog, { nowMs: beforeOpenMs });
    expect(first.isNoOp).toBe(false);
    expect(first.statementsApplied).toBeGreaterThan(0);

    const second = await applyCatalogSyncToD1(env.DB, catalog, { nowMs: beforeOpenMs });
    expect(second.isNoOp).toBe(true);
    expect(second.statementsApplied).toBe(0);

    // Simulate live runtime & admin state
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE variants SET sold = 2, reserved = 1, stock_adjustment = 1 WHERE id = 'prod-mikolaj-crash:std-mag'",
      ),
      env.DB.prepare("UPDATE drops SET sales_enabled = 0 WHERE id = 'drop-01-swiateczny-crash'"),
    ]);

    const labelUpdated = structuredClone(catalog);
    labelUpdated.products[0].variants[0].label = 'Standard (122×122 mm) · Magnes neodymowy';

    const third = await applyCatalogSyncToD1(env.DB, labelUpdated, { nowMs: beforeOpenMs });
    expect(third.isNoOp).toBe(false);

    const variant = await env.DB.prepare(
      "SELECT label, sold, reserved, stock_adjustment FROM variants WHERE id = 'prod-mikolaj-crash:std-mag'",
    ).first<{ label: string; sold: number; reserved: number; stock_adjustment: number }>();
    expect(variant).toEqual({
      label: 'Standard (122×122 mm) · Magnes neodymowy',
      sold: 2,
      reserved: 1,
      stock_adjustment: 1,
    });

    const drop = await env.DB.prepare(
      "SELECT sales_enabled FROM drops WHERE id = 'drop-01-swiateczny-crash'",
    ).first<{ sales_enabled: number }>();
    expect(drop?.sales_enabled).toBe(0);
  });

  it('enforces freeze guard after opens_at and audits explicit overrides', async () => {
    const repriced = structuredClone(catalog);
    repriced.products[0].variants[0].pricePln = 55;

    await expect(applyCatalogSyncToD1(env.DB, repriced, { nowMs: afterOpenMs })).rejects.toThrow(
      CatalogFreezeError,
    );

    const override = await applyCatalogSyncToD1(env.DB, repriced, {
      nowMs: afterOpenMs,
      allowLiveChanges: true,
      overrideReason: 'Approved manual adjustment during test',
    });
    expect(override.overrideUsed).toBe(true);

    const audit = await env.DB.prepare(
      "SELECT action FROM audit_log WHERE action = 'catalog.sync.override' LIMIT 1",
    ).first<{ action: string }>();
    expect(audit?.action).toBe('catalog.sync.override');
  });

  it('rejects overselling and negative counters via SQLite CHECK constraints (I1, I2)', async () => {
    // Edition is 4 + stock_adjustment 1 = 5; sold is 2 -> reserved 4 makes sold+reserved=6 > 5
    await expect(
      env.DB.prepare(
        "UPDATE variants SET reserved = 4 WHERE id = 'prod-mikolaj-crash:std-mag'",
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);

    await expect(
      env.DB.prepare("UPDATE variants SET sold = -1 WHERE id = 'prod-mikolaj-crash:std-mag'").run(),
    ).rejects.toThrow(/CHECK constraint failed/i);

    await expect(
      env.DB.prepare(
        "UPDATE variants SET stock_adjustment = -5 WHERE id = 'prod-mikolaj-crash:std-mag'",
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);
  });
});
