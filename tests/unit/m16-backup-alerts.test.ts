import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { exportLocalSqliteToSql, exportRemoteD1ToSql } from '../../scripts/export-d1';
import { sendSecondaryOwnerAlert } from '../../src/lib/http/alerts';
import {
  decryptBackupBytes,
  encryptBackupBytes,
  generateBackupKeyPair,
} from '../../src/lib/security/backup-crypto';

describe('M16 backup encryption, SQLite export, and secondary owner alerts', () => {
  it('encrypts and decrypts backup bytes via RSA-OAEP-256 + AES-256-GCM and rejects tampering/wrong keys', async () => {
    const keysA = await generateBackupKeyPair();
    const keysB = await generateBackupKeyPair();
    const plaintextSql = 'CREATE TABLE orders (id TEXT PRIMARY KEY);\n-- Zażółć gęślą jaźń';
    const plaintext = new TextEncoder().encode(plaintextSql);

    const encrypted = await encryptBackupBytes(plaintext, keysA.publicKeySpkiB64);
    expect(new TextDecoder().decode(encrypted)).not.toContain('CREATE TABLE');
    expect(new TextDecoder().decode(encrypted)).not.toContain('Zażółć');

    const decrypted = await decryptBackupBytes(encrypted, keysA.privateKeyPkcs8B64);
    expect(new TextDecoder().decode(decrypted)).toBe(plaintextSql);

    // Wrong private key rejected
    await expect(decryptBackupBytes(encrypted, keysB.privateKeyPkcs8B64)).rejects.toThrow();

    // Tampered ciphertext rejected (GCM auth tag verification)
    const parsed = JSON.parse(new TextDecoder().decode(encrypted)) as {
      ciphertext: string;
      [k: string]: unknown;
    };
    const rawCipher = atob(parsed.ciphertext);
    const flipped = btoa(String.fromCharCode(rawCipher.charCodeAt(0) ^ 0xff) + rawCipher.slice(1));
    const tampered = new TextEncoder().encode(JSON.stringify({ ...parsed, ciphertext: flipped }));
    await expect(decryptBackupBytes(tampered, keysA.privateKeyPkcs8B64)).rejects.toThrow();
  });

  it('exports SQLite tables, Polish UTF-8 strings, quotes, NULLs, and indexes cleanly into a fresh DB', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pycshop-m16-'));
    const dbPath = path.join(tmpDir, 'src.sqlite');
    try {
      const src = new DatabaseSync(dbPath);
      src.exec(`
        CREATE TABLE parents (id TEXT PRIMARY KEY, name TEXT NOT NULL, note TEXT);
        CREATE TABLE children (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents(id), qty INTEGER NOT NULL);
        CREATE INDEX children_parent_idx ON children (parent_id);
        INSERT INTO parents (id, name, note) VALUES ('p1', 'Mikołaj O''Brien — Świąteczny', NULL);
        INSERT INTO children (id, parent_id, qty) VALUES ('c1', 'p1', 3);
      `);
      src.close();

      const exported = exportLocalSqliteToSql(dbPath);
      expect(exported.tableCount).toBe(2);
      expect(exported.totalRows).toBe(2);

      const scratch = new DatabaseSync(':memory:');
      scratch.exec(exported.sql);
      expect(scratch.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(scratch.prepare("SELECT name, note FROM parents WHERE id = 'p1'").get()).toEqual({
        name: "Mikołaj O'Brien — Świąteczny",
        note: null,
      });
      expect(scratch.prepare("SELECT qty FROM children WHERE id = 'c1'").get()).toEqual({ qty: 3 });
      scratch.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('sends scrubbed Sentry + webhook alerts and never throws on transport failure', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('ok', { status: 200 }));
    const res = await sendSecondaryOwnerAlert({
      title: 'Test alert',
      message: 'Check phone push',
      details: { email: 'buyer@example.pl', orderId: 'PYC-2026-0001' },
      environment: 'staging',
      sentryDsn: 'https://publickey@o12345.ingest.de.sentry.io/999',
      webhookUrl: 'https://hooks.example.test/alert',
      fetchImpl: fetchMock,
    });

    expect(res.sentrySent).toBe(true);
    expect(res.webhookSent).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const webhookCall = fetchMock.mock.calls.find(
      (call) => String(call[0]) === 'https://hooks.example.test/alert',
    );
    const body = String(webhookCall?.[1]?.body ?? '');
    expect(body).not.toContain('buyer@example.pl');
    expect(body).toContain('PYC-2026-0001');

    // Failure resilience: never throws
    const failingFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('network down');
    });
    const failed = await sendSecondaryOwnerAlert({
      title: 'Offline test',
      message: 'Should not throw',
      environment: 'staging',
      webhookUrl: 'https://hooks.example.test/alert',
      fetchImpl: failingFetch,
    });
    expect(failed.webhookSent).toBe(false);
  });

  it('polls remote D1 export API and reads nested result.result.signed_url', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            result: {
              status: 'active',
              at_bookmark: 'bm-001',
              messages: ['Creating export'],
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            result: {
              status: 'complete',
              at_bookmark: 'bm-001',
              messages: ['Export complete'],
              result: {
                filename: 'dump.sql',
                signed_url: 'https://r2.example.test/dump.sql',
              },
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response('CREATE TABLE orders (id TEXT PRIMARY KEY);', { status: 200 }),
      );

    const out = await exportRemoteD1ToSql({
      accountId: 'acc-1',
      databaseId: 'db-1',
      apiToken: 'tok-1',
      pollIntervalMs: 1,
      fetchImpl: fetchMock,
    });

    expect(out.bookmark).toBe('bm-001');
    expect(out.sql).toContain('CREATE TABLE orders');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      output_format: 'polling',
      current_bookmark: 'bm-001',
    });
    expect(String(fetchMock.mock.calls[2]?.[0])).toBe('https://r2.example.test/dump.sql');
  });
});
