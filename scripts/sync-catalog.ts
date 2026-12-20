import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fetchCmsCatalog, resolveSanityBuildEnv } from '../src/lib/cms/client.ts';
import {
  buildCatalogSyncStatements,
  planCatalogSync,
  type ExistingDropRow,
  type ExistingProductRow,
  type ExistingVariantRow,
  type SqlStatement,
} from '../src/lib/domain/catalog-sync.ts';

const STAGING_D1_ID = 'f28b8211-bd91-400e-bb4e-d2a76c58beda';
const LOCAL_D1_DIR = path.resolve('.cloudflare/state/v3/d1/miniflare-D1DatabaseObject');

function getArgValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

const dryRun = process.argv.includes('--dry-run');
const isRemote = process.argv.includes('--remote');
const mode = getArgValue('--mode') ?? 'staging';
const dbId = getArgValue('--db-id') ?? process.env.D1_DATABASE_ID ?? STAGING_D1_ID;
const allowLiveChanges = process.argv.includes('--allow-live-changes');
const overrideReason = getArgValue('--reason');

function findLocalSqliteFile(): string {
  if (!fs.existsSync(LOCAL_D1_DIR)) {
    throw new Error(
      `Local D1 state directory not found (${LOCAL_D1_DIR}). Run "pnpm db:migrate:local" first.`,
    );
  }
  const files = fs
    .readdirSync(LOCAL_D1_DIR)
    .filter((name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite');

  for (const file of files) {
    const fullPath = path.join(LOCAL_D1_DIR, file);
    const db = new DatabaseSync(fullPath, { readOnly: true });
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => String((row as { name?: unknown }).name ?? ''));
      if (tables.includes('drops') && tables.includes('d1_migrations')) {
        return fullPath;
      }
    } finally {
      db.close();
    }
  }

  throw new Error('No migrated local D1 SQLite database found. Run "pnpm db:migrate:local" first.');
}

function queryRemoteD1<T>(sql: string, batch?: SqlStatement[]): T[] {
  const cfBin = path.resolve('node_modules/cf/bin/cf');
  const args = [cfBin, 'd1', 'query', dbId, '-m', mode];
  if (batch) {
    args.push('--batch', JSON.stringify(batch));
  } else {
    args.push('--sql', sql);
  }

  let raw: string;
  try {
    raw = execFileSync(process.execPath, args, {
      encoding: 'utf8',
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const stderr =
      error && typeof error === 'object' && 'stderr' in error
        ? String((error as { stderr?: unknown }).stderr ?? '').trim()
        : '';
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(stderr ? `cf d1 query failed: ${stderr}` : `cf d1 query failed: ${msg}`, {
      cause: error,
    });
  }

  const parsed = JSON.parse(raw) as Array<{ results?: T[] }> | { results?: T[] };
  if (Array.isArray(parsed)) {
    return (parsed[0]?.results ?? []) as T[];
  }
  return (parsed.results ?? []) as T[];
}

async function main() {
  const cfg = resolveSanityBuildEnv(mode);
  const catalog = await fetchCmsCatalog(cfg);

  let existingDrops: ExistingDropRow[] = [];
  let existingProducts: ExistingProductRow[] = [];
  let existingVariants: ExistingVariantRow[] = [];
  let localDb: DatabaseSync | null = null;

  try {
    if (!dryRun) {
      if (isRemote) {
        existingDrops = queryRemoteD1<ExistingDropRow>(
          'SELECT id, slug, title, opens_at, closes_at, announce_at, max_items_per_order, hold_minutes, catalog_version FROM drops',
        );
        existingProducts = queryRemoteD1<ExistingProductRow>(
          'SELECT id, drop_id, slug, title, position FROM products',
        );
        existingVariants = queryRemoteD1<ExistingVariantRow>(
          'SELECT id, sku, product_id, label, price_minor, edition_size, max_per_order, parcel_size, weight_g, is_active FROM variants',
        );
      } else {
        const sqlitePath = findLocalSqliteFile();
        localDb = new DatabaseSync(sqlitePath);
        localDb.exec('PRAGMA foreign_keys = ON;');
        existingDrops = localDb
          .prepare(
            'SELECT id, slug, title, opens_at, closes_at, announce_at, max_items_per_order, hold_minutes, catalog_version FROM drops',
          )
          .all() as unknown as ExistingDropRow[];
        existingProducts = localDb
          .prepare('SELECT id, drop_id, slug, title, position FROM products')
          .all() as unknown as ExistingProductRow[];
        existingVariants = localDb
          .prepare(
            'SELECT id, sku, product_id, label, price_minor, edition_size, max_per_order, parcel_size, weight_g, is_active FROM variants',
          )
          .all() as unknown as ExistingVariantRow[];
      }
    }

    const nowMs = Date.now();
    const plan = planCatalogSync({
      catalog,
      existingDrops,
      existingProducts,
      existingVariants,
      nowMs,
      allowLiveChanges,
      overrideReason,
    });

    if (plan.isNoOp) {
      console.log('Catalog sync: no changes (idempotent).');
      return;
    }

    console.log(`Catalog sync diff (${plan.diffLines.length} change(s)):`);
    for (const line of plan.diffLines) {
      console.log(`  - ${line}`);
    }

    const statements = buildCatalogSyncStatements(plan, {
      nowMs,
      actor: `cli:${mode}`,
    });

    if (dryRun) {
      console.log(
        `Dry run complete: ${statements.length} statement(s) prepared (nothing written).`,
      );
      return;
    }

    if (isRemote) {
      queryRemoteD1('', statements);
      console.log(`Applied ${statements.length} statement(s) to remote D1 "${dbId}" (${mode}).`);
    } else if (localDb) {
      localDb.exec('BEGIN;');
      try {
        for (const stmt of statements) {
          localDb.prepare(stmt.sql).run(...(stmt.params as SQLInputValue[]));
        }
        localDb.exec('COMMIT;');
      } catch (err) {
        localDb.exec('ROLLBACK;');
        throw err;
      }
      console.log(`Applied ${statements.length} statement(s) to local D1.`);
    }
  } finally {
    localDb?.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
