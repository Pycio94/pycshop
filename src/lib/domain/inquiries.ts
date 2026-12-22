import { z } from 'zod';
import { ApiError } from '../http/error-format';
import { getDropState } from './drop-state';
import { buildEnqueueEmailStatement } from './email-outbox';
import { generateUlid } from './inventory';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidBuyerContact(value: string): boolean {
  const trimmed = value.trim();
  if (EMAIL_PATTERN.test(trimmed)) return true;
  const digits = trimmed.replace(/\D/g, '');
  return /^[+\d\s\-()]+$/.test(trimmed) && digits.length >= 9 && digits.length <= 15;
}

export const DirectInquiryInputSchema = z
  .object({
    variantId: z.string().trim().min(1).max(160),
    qty: z.number().int().min(1).max(20),
    buyerName: z.string().trim().min(2, 'Podaj imię (minimum 2 znaki).').max(100),
    buyerContact: z
      .string()
      .trim()
      .min(5)
      .max(160)
      .refine(
        isValidBuyerContact,
        'Podaj poprawny adres e-mail lub numer telefonu (minimum 9 cyfr).',
      ),
    note: z.string().trim().max(500).optional(),
    turnstileToken: z.string().trim().min(1).max(4096).optional(),
  })
  .strict();

export type DirectInquiryInput = z.infer<typeof DirectInquiryInputSchema>;

interface VariantInquiryRow {
  variant_id: string;
  sku: string;
  label: string;
  price_minor: number;
  edition_size: number;
  stock_adjustment: number;
  sold: number;
  reserved: number;
  max_per_order: number;
  is_active: number;
  product_title: string;
  drop_id: string;
  opens_at: number;
  closes_at: number | null;
  closed_early_at: number | null;
  sales_enabled: number;
}

export interface SubmitDirectInquiryResult {
  inquiryId: string;
  sku: string;
  qty: number;
  unitPriceMinor: number;
  totalMinor: number;
}

/**
 * Validates a hand-to-hand order inquiry strictly against D1 authoritative state/price/stock,
 * queues an owner email in `email_outbox`, and writes a PII-free `audit_log` row atomically.
 * Never mutates `variants.reserved` or `variants.sold`.
 */
export async function submitDirectOrderInquiry(
  db: D1Database,
  params: {
    input: DirectInquiryInput;
    ownerEmail: string;
    nowMs?: number;
  },
): Promise<SubmitDirectInquiryResult> {
  const nowMs = params.nowMs ?? Date.now();
  const row = await db
    .prepare(
      `SELECT v.id AS variant_id, v.sku, v.label, v.price_minor, v.edition_size, v.stock_adjustment,
              v.sold, v.reserved, v.max_per_order, v.is_active,
              p.title AS product_title,
              d.id AS drop_id, d.opens_at, d.closes_at, d.closed_early_at, d.sales_enabled
       FROM variants v
       JOIN products p ON p.id = v.product_id
       JOIN drops d ON d.id = p.drop_id
       WHERE v.id = ? AND v.is_active = 1
       LIMIT 1`,
    )
    .bind(params.input.variantId)
    .first<VariantInquiryRow>();

  if (!row) {
    throw new ApiError('NOT_FOUND', 'Wybrany wariant nie jest dostępny.', 404);
  }

  const available = Math.max(0, row.edition_size + row.stock_adjustment - row.sold - row.reserved);
  const dropState = getDropState(
    {
      opensAt: row.opens_at,
      closesAt: row.closes_at,
      closedEarlyAt: row.closed_early_at,
      salesEnabled: row.sales_enabled === 1,
    },
    nowMs,
    { available, reserved: row.reserved },
  );

  if (dropState.state !== 'live') {
    throw new ApiError('DROP_NOT_LIVE', 'Sprzedaż tego dropu nie jest obecnie otwarta.', 409, {
      state: dropState.state,
      serverNow: nowMs,
    });
  }

  if (params.input.qty > row.max_per_order) {
    throw new ApiError(
      'VALIDATION_FAILED',
      `Maksymalna liczba sztuk dla tego wariantu to ${row.max_per_order}.`,
      400,
      { maxPerOrder: row.max_per_order },
    );
  }

  if (available < params.input.qty) {
    throw new ApiError(
      'INSUFFICIENT_STOCK',
      'Brak wystarczającej liczby dostępnych sztuk dla tego wariantu.',
      409,
      { available, serverNow: nowMs },
    );
  }

  const inquiryId = generateUlid(nowMs);
  const totalMinor = row.price_minor * params.input.qty;

  await db.batch([
    buildEnqueueEmailStatement(db, {
      kind: 'direct_order_inquiry',
      toEmail: params.ownerEmail,
      payload: {
        productTitle: row.product_title,
        variantLabel: row.label,
        sku: row.sku,
        qty: params.input.qty,
        unitPriceMinor: row.price_minor,
        totalMinor,
        buyerName: params.input.buyerName,
        buyerContact: params.input.buyerContact,
        ...(params.input.note ? { note: params.input.note } : {}),
      },
      dedupeKey: `direct_inquiry:${inquiryId}`,
      nowMs,
    }),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
         VALUES (?, ?, 'buyer', 'inquiry.submitted', 'variant', ?, NULL, ?)`,
      )
      .bind(
        generateUlid(nowMs),
        nowMs,
        row.variant_id,
        JSON.stringify({
          inquiryId,
          sku: row.sku,
          qty: params.input.qty,
          totalMinor,
        }),
      ),
  ]);

  return {
    inquiryId,
    sku: row.sku,
    qty: params.input.qty,
    unitPriceMinor: row.price_minor,
    totalMinor,
  };
}
