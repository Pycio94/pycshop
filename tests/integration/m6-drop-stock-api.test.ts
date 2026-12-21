import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import { applyCatalogSyncToD1 } from '../../src/lib/domain/catalog-sync';
import { queryCurrentDropSnapshot } from '../../src/lib/http/drop-queries';

function splitSqlStatements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((stmt) => stmt.trim())
    .filter((stmt) => stmt.length > 0);
}

describe('M6 drop/stock D1 queries', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const opensMs = Date.parse('2026-12-20T17:00:00Z');

  beforeAll(async () => {
    const statements = [
      ...splitSqlStatements(initialMigrationSql),
      ...splitSqlStatements(parcelSizeXsMigrationSql),
    ];
    await env.DB.batch(statements.map((stmt) => env.DB.prepare(stmt)));
  });

  it('returns none on an empty drops table', async () => {
    const snap = await queryCurrentDropSnapshot(env.DB, opensMs);
    expect(snap.dropPayload.state).toBe('none');
    expect(snap.dropPayload.drop).toBeNull();
    expect(snap.stockPayload.variants).toEqual({});
  });

  it('returns clamped cache TTL near opens_at and accurate variant stock buckets', async () => {
    await applyCatalogSyncToD1(env.DB, catalog, { nowMs: opensMs - 60_000 });

    // Upcoming, 2.5s before opening -> cache TTL clamped to 2s
    const upcomingSnap = await queryCurrentDropSnapshot(env.DB, opensMs - 2_500);
    expect(upcomingSnap.dropPayload.state).toBe('upcoming');
    expect(upcomingSnap.cacheMaxAgeSec).toBe(2);

    // Simulate mixed stock states during live drop:
    // std-mag (edition 4): sold 0 -> available 4 -> in_stock (remainingExact null)
    // std-okno (edition 3): sold 1 -> available 2 -> low (remainingExact 2)
    // xl-okno (edition 2): reserved 2 -> available 0 -> held
    await env.DB.batch([
      env.DB.prepare("UPDATE variants SET sold = 1 WHERE id = 'prod-mikolaj-crash:std-okno'"),
      env.DB.prepare("UPDATE variants SET reserved = 2 WHERE id = 'prod-mikolaj-crash:xl-okno'"),
    ]);

    const liveSnap = await queryCurrentDropSnapshot(env.DB, opensMs + 10_000);
    expect(liveSnap.dropPayload.state).toBe('live');
    expect(liveSnap.stockPayload.variants['prod-mikolaj-crash:std-mag']).toMatchObject({
      state: 'in_stock',
      remainingExact: null,
      priceMinor: 4900,
    });
    expect(liveSnap.stockPayload.variants['prod-mikolaj-crash:std-okno']).toMatchObject({
      state: 'low',
      remainingExact: 2,
      priceMinor: 4500,
    });
    expect(liveSnap.stockPayload.variants['prod-mikolaj-crash:xl-okno']).toMatchObject({
      state: 'held',
      remainingExact: null,
      priceMinor: 7900,
    });

    // Free-tier budget check: small single-drop read count
    expect(liveSnap.rowsRead).toBeLessThan(50);

    // Pause switch
    await env.DB.prepare(
      "UPDATE drops SET sales_enabled = 0 WHERE id = 'drop-01-swiateczny-crash'",
    ).run();
    const pausedSnap = await queryCurrentDropSnapshot(env.DB, opensMs + 10_000);
    expect(pausedSnap.dropPayload.state).toBe('paused');

    // Early close
    await env.DB.prepare('UPDATE drops SET sales_enabled = 1, closed_early_at = ? WHERE id = ?')
      .bind(opensMs + 5_000, 'drop-01-swiateczny-crash')
      .run();
    const closedSnap = await queryCurrentDropSnapshot(env.DB, opensMs + 10_000);
    expect(closedSnap.dropPayload.state).toBe('closed');
  });
});
