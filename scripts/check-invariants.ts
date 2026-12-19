import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const STAGING_D1_ID = 'f28b8211-bd91-400e-bb4e-d2a76c58beda';
const LOCAL_D1_DIR = path.resolve('.cloudflare/state/v3/d1/miniflare-D1DatabaseObject');

const isRemote = process.argv.includes('--remote');
const modeIndex = process.argv.indexOf('--mode');
const mode = modeIndex !== -1 ? (process.argv[modeIndex + 1] ?? 'staging') : 'staging';
const idIndex = process.argv.indexOf('--db-id');
const dbId =
  idIndex !== -1 ? process.argv[idIndex + 1] : (process.env.D1_DATABASE_ID ?? STAGING_D1_ID);

const INVARIANT_QUERIES = [
  {
    name: 'I1',
    sql: 'SELECT id, sku FROM variants WHERE sold < 0 OR reserved < 0 OR edition_size + stock_adjustment < 0',
  },
  {
    name: 'I2',
    sql: 'SELECT id, sku FROM variants WHERE sold + reserved > edition_size + stock_adjustment',
  },
  {
    name: 'I3',
    sql: `SELECT v.id, v.sku, v.reserved,
            COALESCE((
              SELECT SUM(ri.qty)
              FROM reservation_items ri
              JOIN reservations r ON r.id = ri.reservation_id
              WHERE ri.variant_id = v.id AND r.status = 'active'
            ), 0) AS active_sum
          FROM variants v
          WHERE v.reserved != COALESCE((
            SELECT SUM(ri.qty)
            FROM reservation_items ri
            JOIN reservations r ON r.id = ri.reservation_id
            WHERE ri.variant_id = v.id AND r.status = 'active'
          ), 0)`,
  },
  {
    name: 'I4',
    sql: `SELECT v.id, v.sku, v.sold,
            COALESCE((
              SELECT SUM(oi.qty)
              FROM order_items oi
              JOIN orders o ON o.id = oi.order_id
              WHERE oi.variant_id = v.id
                AND o.status IN ('paid', 'packed', 'shipped', 'delivered', 'refund_required')
            ), 0) AS sold_sum
          FROM variants v
          WHERE v.sold != COALESCE((
            SELECT SUM(oi.qty)
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id
            WHERE oi.variant_id = v.id
              AND o.status IN ('paid', 'packed', 'shipped', 'delivered', 'refund_required')
          ), 0)`,
  },
];

function findLocalSqliteFile(): string {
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
      if (tables.includes('variants') && tables.includes('d1_migrations')) {
        return fullPath;
      }
    } finally {
      db.close();
    }
  }
  throw new Error('No migrated local D1 SQLite database found. Run "pnpm db:migrate:local" first.');
}

function main() {
  const violations: string[] = [];

  if (isRemote) {
    const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    for (const check of INVARIANT_QUERIES) {
      const raw = execFileSync(
        pnpmCmd,
        ['exec', 'cf', 'd1', 'query', dbId, '-m', mode, '--sql', check.sql],
        {
          encoding: 'utf8',
          shell: process.platform === 'win32',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      const parsed = JSON.parse(raw) as Array<{ results?: unknown[] }>;
      const rows = parsed[0]?.results ?? [];
      if (rows.length > 0) {
        violations.push(`${check.name}: ${JSON.stringify(rows)}`);
      }
    }
  } else {
    const db = new DatabaseSync(findLocalSqliteFile(), { readOnly: true });
    try {
      for (const check of INVARIANT_QUERIES) {
        const rows = db.prepare(check.sql).all();
        if (rows.length > 0) {
          violations.push(`${check.name}: ${JSON.stringify(rows)}`);
        }
      }
    } finally {
      db.close();
    }
  }

  if (violations.length > 0) {
    console.error(`Invariant violations detected (${violations.length}):`);
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }

  console.log(`Invariants I1–I4 OK (${isRemote ? `remote ${mode}` : 'local'}).`);
}

main();
