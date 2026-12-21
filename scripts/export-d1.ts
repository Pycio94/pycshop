import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const LOCAL_D1_DIR = path.resolve('.cloudflare/state/v3/d1/miniflare-D1DatabaseObject');

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Non-finite numeric value in dump: ${value}`);
    return String(value);
  }
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'string') {
    return `'${value.replaceAll("'", "''")}'`;
  }
  if (value instanceof Uint8Array) {
    const hex = Array.from(value, (b) => b.toString(16).padStart(2, '0')).join('');
    return `X'${hex}'`;
  }
  throw new Error(`Unsupported SQLite value type: ${typeof value}`);
}

/**
 * Exports a local SQLite database file to deterministic SQL (tables, rows, secondary indexes).
 * Safe for restoring into a fresh scratch SQLite database with `PRAGMA foreign_keys = OFF`.
 */
export function exportLocalSqliteToSql(sqlitePath: string): {
  sql: string;
  tableCount: number;
  totalRows: number;
  rowCounts: Record<string, number>;
} {
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const lines: string[] = [
      '-- pycshop deterministic SQLite backup export',
      `-- exported_at_utc: ${new Date().toISOString()}`,
      'PRAGMA foreign_keys = OFF;',
    ];

    const tables = db
      .prepare(
        `SELECT name, sql FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL
         ORDER BY name ASC`,
      )
      .all() as Array<{ name: string; sql: string }>;

    const rowCounts: Record<string, number> = {};
    let totalRows = 0;

    for (const table of tables) {
      lines.push('');
      lines.push(`${table.sql};`);
      const rows = db.prepare(`SELECT * FROM ${quoteIdent(table.name)}`).all() as Array<
        Record<string, unknown>
      >;
      rowCounts[table.name] = rows.length;
      totalRows += rows.length;

      for (const row of rows) {
        const cols = Object.keys(row);
        const colSql = cols.map(quoteIdent).join(', ');
        const valSql = cols.map((c) => sqlLiteral(row[c])).join(', ');
        lines.push(`INSERT INTO ${quoteIdent(table.name)} (${colSql}) VALUES (${valSql});`);
      }
    }

    const indexes = db
      .prepare(
        `SELECT sql FROM sqlite_master
         WHERE type = 'index' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL
         ORDER BY name ASC`,
      )
      .all() as Array<{ sql: string }>;

    if (indexes.length > 0) {
      lines.push('');
      for (const idx of indexes) {
        lines.push(`${idx.sql};`);
      }
    }

    lines.push('');
    lines.push('PRAGMA foreign_keys = ON;');
    lines.push('');

    return {
      sql: lines.join('\n'),
      tableCount: tables.length,
      totalRows,
      rowCounts,
    };
  } finally {
    db.close();
  }
}

export function findLocalD1SqliteFile(): string {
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

interface D1ExportPollResponse {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: {
    status?: string;
    signed_url?: string;
    at_bookmark?: string;
    error?: string;
    messages?: string[];
    result?: {
      signed_url?: string;
      filename?: string;
    };
  };
}

/**
 * Exports a remote Cloudflare D1 database via the official D1 HTTP Export API (`output_format: "polling"`).
 */
export async function exportRemoteD1ToSql(params: {
  accountId: string;
  databaseId: string;
  apiToken: string;
  timeoutMs?: number;
  pollIntervalMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ sql: string; bookmark?: string }> {
  const timeoutMs = params.timeoutMs ?? 120_000;
  const pollIntervalMs = params.pollIntervalMs ?? 2_000;
  const fetchFn = params.fetchImpl ?? fetch;
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(params.accountId)}/d1/database/${encodeURIComponent(params.databaseId)}/export`;
  const startedAt = Date.now();
  let bookmark: string | undefined;

  while (Date.now() - startedAt < timeoutMs) {
    const body = bookmark
      ? { output_format: 'polling', current_bookmark: bookmark }
      : { output_format: 'polling' };

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      throw new Error(`D1 export API failed with HTTP ${res.status}`);
    }

    const data = (await res.json()) as D1ExportPollResponse;
    if (!data.success) {
      const msg = data.errors?.map((e) => e.message).join('; ') || 'unknown error';
      throw new Error(`D1 export API error: ${msg}`);
    }

    const result = data.result;
    if (result?.error) {
      throw new Error(`D1 export error: ${result.error}`);
    }
    if (result?.at_bookmark) {
      bookmark = result.at_bookmark;
    }

    if (result?.status === 'complete') {
      const signedUrl = result.result?.signed_url ?? result.signed_url;
      if (!signedUrl) {
        throw new Error('D1 export completed without a signed_url.');
      }
      const sqlRes = await fetchFn(signedUrl);
      if (!sqlRes.ok) {
        throw new Error(`Failed to download D1 export SQL (HTTP ${sqlRes.status})`);
      }
      const sql = await sqlRes.text();
      if (!sql.includes('CREATE TABLE')) {
        throw new Error('Downloaded D1 export does not contain CREATE TABLE statements.');
      }
      return { sql, bookmark };
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`D1 export timed out after ${timeoutMs}ms.`);
}

function parseArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : undefined;
}

async function main() {
  const isRemote = process.argv.includes('--remote');
  const outputPath = parseArgValue('--output');
  if (!outputPath) {
    throw new Error('Missing --output <path.sql>');
  }

  const resolvedOut = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });

  if (isRemote) {
    const dbId = parseArgValue('--db-id') ?? process.env.D1_DATABASE_ID;
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const apiToken = process.env.CLOUDFLARE_API_TOKEN;
    if (!dbId || !accountId || !apiToken) {
      throw new Error(
        'Remote export requires --db-id (or D1_DATABASE_ID), CLOUDFLARE_ACCOUNT_ID, and CLOUDFLARE_API_TOKEN.',
      );
    }
    const result = await exportRemoteD1ToSql({ accountId, databaseId: dbId, apiToken });
    fs.writeFileSync(resolvedOut, result.sql, 'utf8');
    console.log(
      `Exported remote D1 (${dbId}) -> ${resolvedOut} (${Buffer.byteLength(result.sql, 'utf8')} bytes, bookmark=${result.bookmark ?? 'n/a'}).`,
    );
    return;
  }

  const sqlitePath = findLocalD1SqliteFile();
  const result = exportLocalSqliteToSql(sqlitePath);
  fs.writeFileSync(resolvedOut, result.sql, 'utf8');
  console.log(
    `Exported local D1 (${result.tableCount} tables, ${result.totalRows} rows) -> ${resolvedOut} (${Buffer.byteLength(result.sql, 'utf8')} bytes).`,
  );
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
