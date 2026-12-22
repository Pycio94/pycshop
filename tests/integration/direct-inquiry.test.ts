import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import initialMigrationSql from '../../migrations/0001_initial.sql?raw';
import payloadHashMigrationSql from '../../migrations/0002_reservation_payload_hash.sql?raw';
import waitlistTokensMigrationSql from '../../migrations/0003_waitlist_tokens.sql?raw';
import parcelSizeXsMigrationSql from '../../migrations/0004_parcel_size_xs.sql?raw';
import consentVersionMigrationSql from '../../migrations/0005_order_consent_version.sql?raw';
import { submitDirectOrderInquiry } from '../../src/lib/domain/inquiries';

function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

describe('direct order inquiries on real workerd + D1', () => {
  const nowMs = Date.parse('2026-12-22T14:00:00Z');

  beforeAll(async () => {
    const stmts = [
      ...splitSql(initialMigrationSql),
      ...splitSql(payloadHashMigrationSql),
      ...splitSql(waitlistTokensMigrationSql),
      ...splitSql(parcelSizeXsMigrationSql),
      ...splitSql(consentVersionMigrationSql),
    ];
    await env.DB.batch(stmts.map((s) => env.DB.prepare(s)));

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO drops (id, slug, title, opens_at, closes_at, max_items_per_order, hold_minutes, catalog_version, synced_at, sales_enabled)
         VALUES ('drop-inq-live', 'drop-inq-live', 'Drop Live', ?, ?, 3, 10, 1, ?, 1)`,
      ).bind(nowMs - 60_000, nowMs + 3_600_000, nowMs - 60_000),
      env.DB.prepare(
        `INSERT INTO products (id, drop_id, slug, title, position)
         VALUES ('prod-inq-1', 'drop-inq-live', 'mikolaj-inq', 'Mikołaj', 1)`,
      ),
      env.DB.prepare(
        `INSERT INTO variants (id, product_id, sku, label, price_minor, edition_size, stock_adjustment, sold, reserved, max_per_order, parcel_size, weight_g, is_active)
         VALUES ('prod-inq-1:std', 'prod-inq-1', 'INQ-001', 'Standard', 4900, 3, 0, 1, 0, 2, 'A', 40, 1)`,
      ),
      env.DB.prepare(
        `INSERT INTO drops (id, slug, title, opens_at, closes_at, max_items_per_order, hold_minutes, catalog_version, synced_at, sales_enabled)
         VALUES ('drop-inq-paused', 'drop-inq-paused', 'Drop Paused', ?, ?, 3, 10, 1, ?, 0)`,
      ).bind(nowMs - 60_000, nowMs + 3_600_000, nowMs - 60_000),
      env.DB.prepare(
        `INSERT INTO products (id, drop_id, slug, title, position)
         VALUES ('prod-inq-2', 'drop-inq-paused', 'renifer-inq', 'Renifer', 1)`,
      ),
      env.DB.prepare(
        `INSERT INTO variants (id, product_id, sku, label, price_minor, edition_size, stock_adjustment, sold, reserved, max_per_order, parcel_size, weight_g, is_active)
         VALUES ('prod-inq-2:std', 'prod-inq-2', 'INQ-002', 'Standard', 3900, 5, 0, 0, 0, 2, 'A', 35, 1)`,
      ),
    ]);
  });

  it('queues owner email with D1 authoritative price, writes PII-free audit_log, and never mutates stock', async () => {
    const res = await submitDirectOrderInquiry(env.DB, {
      input: {
        variantId: 'prod-inq-1:std',
        qty: 2,
        buyerName: 'Piotr Test',
        buyerContact: 'piotr@example.pl',
        note: 'Odbiór osobisty',
      },
      ownerEmail: 'kontakt@pyclab.pl',
      nowMs,
    });

    expect(res.unitPriceMinor).toBe(4900);
    expect(res.totalMinor).toBe(9800);
    expect(res.sku).toBe('INQ-001');

    const variant = await env.DB.prepare(
      "SELECT sold, reserved FROM variants WHERE id = 'prod-inq-1:std'",
    ).first<{ sold: number; reserved: number }>();
    expect(variant).toEqual({ sold: 1, reserved: 0 });

    const outbox = await env.DB.prepare(
      'SELECT kind, to_email, payload FROM email_outbox WHERE dedupe_key = ?',
    )
      .bind(`direct_inquiry:${res.inquiryId}`)
      .first<{ kind: string; to_email: string; payload: string }>();
    expect(outbox?.kind).toBe('direct_order_inquiry');
    expect(outbox?.to_email).toBe('kontakt@pyclab.pl');
    expect(JSON.parse(outbox!.payload)).toMatchObject({
      productTitle: 'Mikołaj',
      sku: 'INQ-001',
      qty: 2,
      unitPriceMinor: 4900,
      totalMinor: 9800,
      buyerName: 'Piotr Test',
      buyerContact: 'piotr@example.pl',
      note: 'Odbiór osobisty',
    });

    const audit = await env.DB.prepare(
      "SELECT actor, action, after FROM audit_log WHERE entity_id = 'prod-inq-1:std' AND action = 'inquiry.submitted'",
    ).first<{ actor: string; action: string; after: string }>();
    expect(audit?.actor).toBe('buyer');
    expect(audit?.after).not.toContain('piotr@example.pl');
    expect(audit?.after).not.toContain('Piotr Test');
    expect(JSON.parse(audit!.after)).toMatchObject({
      inquiryId: res.inquiryId,
      sku: 'INQ-001',
      qty: 2,
      totalMinor: 9800,
    });
  });

  it('rejects paused drops, qty > max_per_order, and qty > available', async () => {
    await expect(
      submitDirectOrderInquiry(env.DB, {
        input: {
          variantId: 'prod-inq-2:std',
          qty: 1,
          buyerName: 'Anna',
          buyerContact: '600123456',
        },
        ownerEmail: 'kontakt@pyclab.pl',
        nowMs,
      }),
    ).rejects.toMatchObject({ code: 'DROP_NOT_LIVE', status: 409 });

    await expect(
      submitDirectOrderInquiry(env.DB, {
        input: {
          variantId: 'prod-inq-1:std',
          qty: 3,
          buyerName: 'Anna',
          buyerContact: '600123456',
        },
        ownerEmail: 'kontakt@pyclab.pl',
        nowMs,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });

    await env.DB.prepare("UPDATE variants SET sold = 2 WHERE id = 'prod-inq-1:std'").run();
    await expect(
      submitDirectOrderInquiry(env.DB, {
        input: {
          variantId: 'prod-inq-1:std',
          qty: 2,
          buyerName: 'Anna',
          buyerContact: '600123456',
        },
        ownerEmail: 'kontakt@pyclab.pl',
        nowMs,
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK', status: 409 });
  });
});
