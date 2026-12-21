import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  decryptBackupBytes,
  encryptBackupBytes,
  generateBackupKeyPair,
} from '../src/lib/security/backup-crypto.ts';
import { exportLocalSqliteToSql, findLocalD1SqliteFile } from './export-d1.ts';

const DRILL_DIR = path.resolve('.dev/restore-drill');
const RTO_TARGET_MS = 2 * 60 * 60 * 1000;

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

function hasAgeCli(): boolean {
  try {
    execFileSync('age', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

async function main() {
  const startedAt = performance.now();
  fs.rmSync(DRILL_DIR, { recursive: true, force: true });
  fs.mkdirSync(DRILL_DIR, { recursive: true });

  try {
    // 1. Export local D1 SQLite database
    const sourcePath = findLocalD1SqliteFile();
    const exported = exportLocalSqliteToSql(sourcePath);
    const plaintextBytes = new TextEncoder().encode(exported.sql);

    // 2. Encrypt + verify ciphertext hides plaintext SQL + decrypt
    let encryptionMode: 'age-cli' | 'webcrypto-rsa-oaep-aes-gcm';
    let decryptedSql: string;
    let encryptedSizeBytes: number;

    if (hasAgeCli()) {
      encryptionMode = 'age-cli';
      const keyFile = path.join(DRILL_DIR, 'drill.key');
      const encFile = path.join(DRILL_DIR, 'backup.sql.age');
      const pubOut = execFileSync('age-keygen', ['-o', keyFile], { encoding: 'utf8' });
      const pubLine = pubOut
        .split(/\r?\n/)
        .find((l) => l.startsWith('Public key: '))
        ?.replace('Public key: ', '')
        .trim();
      if (!pubLine) throw new Error('Failed to parse age public key during drill.');

      const plainFile = path.join(DRILL_DIR, 'backup.sql');
      fs.writeFileSync(plainFile, plaintextBytes);
      execFileSync('age', ['-r', pubLine, '-o', encFile, plainFile]);
      fs.rmSync(plainFile, { force: true });

      const cipherBytes = fs.readFileSync(encFile);
      encryptedSizeBytes = cipherBytes.byteLength;
      if (cipherBytes.toString('utf8').includes('CREATE TABLE')) {
        throw new Error('Encrypted backup leaked plaintext CREATE TABLE!');
      }
      decryptedSql = execFileSync('age', ['-d', '-i', keyFile, encFile], { encoding: 'utf8' });
    } else {
      encryptionMode = 'webcrypto-rsa-oaep-aes-gcm';
      const keys = await generateBackupKeyPair();
      const encFile = path.join(DRILL_DIR, 'backup.sql.enc');
      const cipherBytes = await encryptBackupBytes(plaintextBytes, keys.publicKeySpkiB64);
      fs.writeFileSync(encFile, cipherBytes);
      encryptedSizeBytes = cipherBytes.byteLength;
      if (new TextDecoder().decode(cipherBytes).includes('CREATE TABLE')) {
        throw new Error('Encrypted backup leaked plaintext CREATE TABLE!');
      }
      const decryptedBytes = await decryptBackupBytes(cipherBytes, keys.privateKeyPkcs8B64);
      decryptedSql = new TextDecoder().decode(decryptedBytes);
    }

    // 3. Restore into a brand-new scratch SQLite database
    const scratchPath = path.join(DRILL_DIR, 'scratch-restore.sqlite');
    const scratchDb = new DatabaseSync(scratchPath);
    try {
      scratchDb.exec(decryptedSql);

      // 4. Verify FK integrity
      const fkViolations = scratchDb.prepare('PRAGMA foreign_key_check').all();
      if (fkViolations.length > 0) {
        throw new Error(`Foreign key violations after restore: ${JSON.stringify(fkViolations)}`);
      }

      // 5. Verify exact row-count parity for every table
      for (const [table, expectedCount] of Object.entries(exported.rowCounts)) {
        const row = scratchDb.prepare(`SELECT COUNT(*) AS cnt FROM ${quoteIdent(table)}`).get() as {
          cnt: number;
        };
        if (Number(row.cnt) !== expectedCount) {
          throw new Error(
            `Row-count mismatch on table ${table}: expected ${expectedCount}, got ${row.cnt}`,
          );
        }
      }

      // 6. Verify all inventory invariants I1-I4
      for (const check of INVARIANT_QUERIES) {
        const rows = scratchDb.prepare(check.sql).all();
        if (rows.length > 0) {
          throw new Error(`Invariant ${check.name} failed after restore: ${JSON.stringify(rows)}`);
        }
      }
    } finally {
      scratchDb.close();
    }

    const durationMs = Math.round(performance.now() - startedAt);
    console.log(
      JSON.stringify(
        {
          ok: true,
          encryptionMode,
          tableCount: exported.tableCount,
          totalRows: exported.totalRows,
          plaintextBytes: plaintextBytes.byteLength,
          encryptedSizeBytes,
          durationMs,
          rtoTargetMs: RTO_TARGET_MS,
          invariantsOk: true,
          foreignKeysOk: true,
        },
        null,
        2,
      ),
    );
  } finally {
    fs.rmSync(DRILL_DIR, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
