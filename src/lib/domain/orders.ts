import type {
  CreatePaymentResult,
  NormalizedPaymentEvent,
  PaymentProvider,
} from '../adapters/payments/types';
import { ApiError } from '../http/error-format';
import { generateRandomToken, sha256Hex } from '../security/hmac';
import { buildEnqueueEmailStatement } from './email-outbox';
import {
  cancelPaidOrderWithStock,
  convertHoldToPaidOrder,
  extendReservationHoldOnce,
  generateUlid,
  getCurrentReservation,
  reacquireStockForLatePayment,
} from './inventory';
import { LEGAL_CONSENT_VERSION } from './legal';
import {
  maskEmail,
  maskFullName,
  maskPhone,
  maskShippingSummary,
  type OrderStatus,
} from './order-state';
import { getShippingOption, type ShippingMethod } from './shipping';

export interface CreateOrderInput {
  fullName: string;
  email: string;
  phone: string;
  shippingMethod: ShippingMethod;
  shippingData:
    | { lockerCode: string; lockerAddress?: string }
    | { street: string; postalCode: string; city: string };
  consentVersion?: string;
}

export interface OrderSummaryResult {
  items: Array<{
    variantId: string;
    qty: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }>;
  subtotalMinor: number;
  shippingMethod: ShippingMethod;
  shippingMinor: number;
  totalMinor: number;
  currency: 'PLN';
}

export interface CreatedOrderResult {
  orderId: string;
  publicNumber: string;
  status: OrderStatus;
  accessToken: string;
  statusUrl: string;
  reservationId: string;
  payment: CreatePaymentResult;
  summary: OrderSummaryResult;
}

interface ReservationDetailItemRow {
  variant_id: string;
  qty: number;
  unit_price_minor: number;
  sku: string;
  product_title: string;
  label: string;
}

interface ExistingOrderRow {
  id: string;
  public_number: string;
  status: OrderStatus;
  subtotal_minor: number;
  shipping_minor: number;
  total_minor: number;
  shipping_method: ShippingMethod;
}

function buildAuditStmt(
  db: D1Database,
  params: {
    nowMs: number;
    actor: string;
    action: string;
    entityId: string;
    before: Record<string, unknown> | null;
    after: Record<string, unknown>;
  },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
       VALUES (?, ?, ?, ?, 'order', ?, ?, ?)`,
    )
    .bind(
      generateUlid(params.nowMs),
      params.nowMs,
      params.actor,
      params.action,
      params.entityId,
      params.before ? JSON.stringify(params.before) : null,
      JSON.stringify(params.after),
    );
}

const DEFAULT_SITE_URL = 'https://pycshop-staging.krepiec15.workers.dev';
/** One-time extension when redirecting to Stripe Hosted Checkout (covers 31-min session TTL). */
export const STRIPE_HOLD_EXTENSION_MS = 32 * 60_000;
const STRIPE_SESSION_TTL_SEC = 31 * 60;

/**
 * Creates a `pending_payment` order + `order_items` + `payments` row from the caller's active hold
 * in one atomic D1 batch, snapshotting prices from `reservation_items` (invariant `I6`).
 */
export async function createOrderFromHold(
  db: D1Database,
  params: {
    sessionHash: string;
    input: CreateOrderInput;
    paymentProvider: PaymentProvider;
    siteUrl?: string;
    nowMs?: number;
  },
): Promise<CreatedOrderResult> {
  const nowMs = params.nowMs ?? Date.now();
  const baseUrl = (params.siteUrl ?? DEFAULT_SITE_URL).replace(/\/+$/, '');
  const reservation = await getCurrentReservation(db, params.sessionHash, nowMs);
  if (!reservation) {
    throw new ApiError(
      'RESERVATION_EXPIRED',
      'Twoja rezerwacja wygasła. Dodaj produkty ponownie.',
      409,
      { serverNow: nowMs },
    );
  }

  const shippingOption = getShippingOption(
    params.input.shippingMethod,
    reservation.maxParcelSize,
    reservation.subtotalMinor,
  );
  const totalMinor = reservation.subtotalMinor + shippingOption.priceMinor;

  const summary: OrderSummaryResult = {
    items: reservation.items,
    subtotalMinor: reservation.subtotalMinor,
    shippingMethod: params.input.shippingMethod,
    shippingMinor: shippingOption.priceMinor,
    totalMinor,
    currency: 'PLN',
  };

  const itemsRes = await db
    .prepare(
      `SELECT ri.variant_id, ri.qty, ri.unit_price_minor, v.sku, p.title AS product_title, v.label
       FROM reservation_items ri
       JOIN variants v ON v.id = ri.variant_id
       JOIN products p ON p.id = v.product_id
       WHERE ri.reservation_id = ?
       ORDER BY ri.variant_id ASC`,
    )
    .bind(reservation.id)
    .all<ReservationDetailItemRow>();

  const detailItems = itemsRes.results ?? [];
  if (detailItems.length === 0) {
    throw new ApiError(
      'RESERVATION_EXPIRED',
      'Twoja rezerwacja wygasła. Dodaj produkty ponownie.',
      409,
      { serverNow: nowMs },
    );
  }

  const shippingLineLabel =
    params.input.shippingMethod === 'inpost_locker'
      ? shippingOption.freeShippingApplied
        ? 'Dostawa: InPost Paczkomat 24/7 (Gratis)'
        : 'Dostawa: InPost Paczkomat 24/7'
      : 'Dostawa: Kurier pod adres';

  const lineItems = [
    ...detailItems.map((item) => ({
      name: `${item.product_title} — ${item.label}`,
      unitAmountMinor: item.unit_price_minor,
      qty: item.qty,
    })),
    {
      name: shippingLineLabel,
      unitAmountMinor: shippingOption.priceMinor,
      qty: 1,
    },
  ];

  // Reuse an existing pending_payment order for this hold (idempotent checkout retry).
  const existing = await db
    .prepare(
      `SELECT id, public_number, status, subtotal_minor, shipping_minor, total_minor, shipping_method
       FROM orders
       WHERE reservation_id = ?
       LIMIT 1`,
    )
    .bind(reservation.id)
    .first<ExistingOrderRow>();

  if (existing) {
    if (existing.status !== 'pending_payment') {
      throw new ApiError(
        'VALIDATION_FAILED',
        'To zamówienie zostało już przekazane do realizacji.',
        409,
      );
    }

    const accessToken = generateRandomToken(16);
    const accessTokenHash = await sha256Hex(accessToken);
    const retryTotalMinor = existing.subtotal_minor + shippingOption.priceMinor;
    const consentVersion = params.input.consentVersion ?? LEGAL_CONSENT_VERSION;

    await db
      .prepare(
        `UPDATE orders
         SET email = ?, full_name = ?, phone = ?, shipping_method = ?, shipping_data = ?,
             shipping_minor = ?, total_minor = ?, access_token_hash = ?, consent_version = ?
         WHERE id = ? AND status = 'pending_payment'`,
      )
      .bind(
        params.input.email.trim().toLowerCase(),
        params.input.fullName.trim(),
        params.input.phone.trim(),
        params.input.shippingMethod,
        JSON.stringify(params.input.shippingData),
        shippingOption.priceMinor,
        retryTotalMinor,
        accessTokenHash,
        consentVersion,
        existing.id,
      )
      .run();

    const payment = await params.paymentProvider.createPayment({
      reservationId: reservation.id,
      orderId: existing.id,
      publicNumber: existing.public_number,
      amountMinor: retryTotalMinor,
      currency: 'PLN',
      customerEmail: params.input.email,
      customerName: params.input.fullName,
      description: `pycshop ${existing.public_number}`,
      lineItems,
      successUrl: `${baseUrl}/zamowienie/${accessToken}?paid=1`,
      cancelUrl: `${baseUrl}/kasa?cancelled=1`,
      expiresAtSec: Math.floor(nowMs / 1000) + STRIPE_SESSION_TTL_SEC,
      idempotencyKey: `checkout_${existing.id}_${nowMs}`,
    });

    if (payment.redirectUrl) {
      await extendReservationHoldOnce(db, {
        reservationId: reservation.id,
        minExpiresAt: nowMs + STRIPE_HOLD_EXTENSION_MS,
        nowMs,
      });
    }

    await db
      .prepare(
        `INSERT OR IGNORE INTO payments (id, order_id, provider, provider_ref, status, amount_minor, currency, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', ?, 'PLN', ?, ?)`,
      )
      .bind(
        generateUlid(nowMs),
        existing.id,
        payment.provider,
        payment.providerRef,
        retryTotalMinor,
        nowMs,
        nowMs,
      )
      .run();

    return {
      orderId: existing.id,
      publicNumber: existing.public_number,
      status: existing.status,
      accessToken,
      statusUrl: `/zamowienie/${accessToken}`,
      reservationId: reservation.id,
      payment,
      summary: {
        ...summary,
        subtotalMinor: existing.subtotal_minor,
        shippingMinor: shippingOption.priceMinor,
        totalMinor: retryTotalMinor,
        shippingMethod: params.input.shippingMethod,
      },
    };
  }

  const orderId = generateUlid(nowMs);
  const accessToken = generateRandomToken(16);
  const accessTokenHash = await sha256Hex(accessToken);
  const year = new Date(nowMs).getUTCFullYear();
  const consentVersion = params.input.consentVersion ?? LEGAL_CONSENT_VERSION;

  await db.batch([
    db.prepare("UPDATE counters SET value = value + 1 WHERE name = 'order_number'"),
    db
      .prepare(
        `INSERT INTO orders
           (id, public_number, status, reservation_id, email, full_name, phone, shipping_method, shipping_data,
            subtotal_minor, shipping_minor, total_minor, currency, access_token_hash, created_at, consent_version)
         VALUES
           (?, 'PYC-' || ? || '-' || printf('%04d', (SELECT value FROM counters WHERE name = 'order_number')),
            'pending_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PLN', ?, ?, ?)`,
      )
      .bind(
        orderId,
        String(year),
        reservation.id,
        params.input.email.trim().toLowerCase(),
        params.input.fullName.trim(),
        params.input.phone.trim(),
        params.input.shippingMethod,
        JSON.stringify(params.input.shippingData),
        reservation.subtotalMinor,
        shippingOption.priceMinor,
        totalMinor,
        accessTokenHash,
        nowMs,
        consentVersion,
      ),
    ...detailItems.map((item) =>
      db
        .prepare(
          `INSERT INTO order_items
             (order_id, variant_id, sku, title_snapshot, label_snapshot, unit_price_minor, qty)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          orderId,
          item.variant_id,
          item.sku,
          item.product_title,
          item.label,
          item.unit_price_minor,
          item.qty,
        ),
    ),
    buildAuditStmt(db, {
      nowMs,
      actor: 'buyer',
      action: 'order.created',
      entityId: orderId,
      before: null,
      after: {
        status: 'pending_payment',
        reservationId: reservation.id,
        totalMinor,
        consentVersion,
      },
    }),
  ]);

  const created = await db
    .prepare('SELECT public_number FROM orders WHERE id = ? LIMIT 1')
    .bind(orderId)
    .first<{ public_number: string }>();

  const publicNumber = created?.public_number ?? `PYC-${year}-0000`;

  const payment = await params.paymentProvider.createPayment({
    reservationId: reservation.id,
    orderId,
    publicNumber,
    amountMinor: totalMinor,
    currency: 'PLN',
    customerEmail: params.input.email,
    customerName: params.input.fullName,
    description: `pycshop ${publicNumber}`,
    lineItems,
    successUrl: `${baseUrl}/zamowienie/${accessToken}?paid=1`,
    cancelUrl: `${baseUrl}/kasa?cancelled=1`,
    expiresAtSec: Math.floor(nowMs / 1000) + STRIPE_SESSION_TTL_SEC,
    idempotencyKey: `checkout_${orderId}_${nowMs}`,
  });

  if (payment.redirectUrl) {
    await extendReservationHoldOnce(db, {
      reservationId: reservation.id,
      minExpiresAt: nowMs + STRIPE_HOLD_EXTENSION_MS,
      nowMs,
    });
  }

  await db
    .prepare(
      `INSERT INTO payments (id, order_id, provider, provider_ref, status, amount_minor, currency, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending', ?, 'PLN', ?, ?)`,
    )
    .bind(
      generateUlid(nowMs),
      orderId,
      payment.provider,
      payment.providerRef,
      totalMinor,
      nowMs,
      nowMs,
    )
    .run();

  return {
    orderId,
    publicNumber,
    status: 'pending_payment',
    accessToken,
    statusUrl: `/zamowienie/${accessToken}`,
    reservationId: reservation.id,
    payment,
    summary,
  };
}

export type WebhookOutcome =
  | 'duplicate'
  | 'unknown_ref'
  | 'unconfirmed'
  | 'amount_mismatch'
  | 'already_paid'
  | 'paid'
  | 'late_paid_reacquired'
  | 'refund_required'
  | 'payment_failed'
  | 'payment_expired'
  | 'refunded'
  | 'ignored';

interface WebhookOrderRow {
  payment_id: string;
  order_id: string;
  public_number: string;
  order_status: OrderStatus;
  reservation_id: string;
  reservation_status: string;
  email: string;
  total_minor: number;
}

/**
 * Processes a normalized payment webhook idempotently via `payment_events` (SPEC.md §§3.4, 3.5, 4.1).
 * When `paymentProvider` is supplied, confirms `payment.succeeded` via the provider API BEFORE recording `payment_events`.
 */
export async function processPaymentWebhookEvent(
  db: D1Database,
  params: {
    provider: string;
    event: NormalizedPaymentEvent;
    siteUrl: string;
    paymentProvider?: PaymentProvider;
    ownerAlertEmail?: string;
    statusTokenForEmail?: string;
    nowMs?: number;
  },
): Promise<{ outcome: WebhookOutcome; orderId?: string }> {
  const nowMs = params.nowMs ?? Date.now();
  const baseUrl = params.siteUrl.replace(/\/+$/, '');

  // Confirm succeeded payment with provider API before inserting into payment_events so transient 5xx allows retry.
  let authoritativeAmountMinor = params.event.amountMinor;
  if (params.event.type === 'payment.succeeded' && params.paymentProvider) {
    const confirmed = await params.paymentProvider.getPaymentStatus(params.event.providerRef);
    if (confirmed.status !== 'succeeded') {
      return { outcome: 'unconfirmed' };
    }
    if (confirmed.amountMinor !== undefined) {
      authoritativeAmountMinor = confirmed.amountMinor;
    }
  }

  const insertEvent = await db
    .prepare(
      `INSERT OR IGNORE INTO payment_events (provider, event_id, type, received_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(params.provider, params.event.eventId, params.event.type, nowMs)
    .run();

  if (Number(insertEvent.meta?.changes ?? 0) !== 1) {
    return { outcome: 'duplicate' };
  }

  const recordOutcome = (outcome: WebhookOutcome) =>
    db
      .prepare(
        `UPDATE payment_events
         SET processed_at = ?, outcome = ?
         WHERE provider = ? AND event_id = ?`,
      )
      .bind(nowMs, outcome, params.provider, params.event.eventId);

  let row = await db
    .prepare(
      `SELECT p.id AS payment_id, o.id AS order_id, o.public_number, o.status AS order_status,
              o.reservation_id, r.status AS reservation_status, o.email, o.total_minor
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN reservations r ON r.id = o.reservation_id
       WHERE p.provider_ref = ?
       LIMIT 1`,
    )
    .bind(params.event.providerRef)
    .first<WebhookOrderRow>();

  // For charge.refunded (which references pi_... rather than cs_...), fall back to metadata.order_id.
  if (!row && params.event.type === 'payment.refunded' && params.event.orderId) {
    row = await db
      .prepare(
        `SELECT p.id AS payment_id, o.id AS order_id, o.public_number, o.status AS order_status,
                o.reservation_id, r.status AS reservation_status, o.email, o.total_minor
         FROM payments p
         JOIN orders o ON o.id = p.order_id
         JOIN reservations r ON r.id = o.reservation_id
         WHERE p.order_id = ? AND p.provider = ?
         ORDER BY p.created_at DESC
         LIMIT 1`,
      )
      .bind(params.event.orderId, params.provider)
      .first<WebhookOrderRow>();
  }

  if (!row) {
    await recordOutcome('unknown_ref').run();
    return { outcome: 'unknown_ref' };
  }

  const statusUrl = params.statusTokenForEmail
    ? `${baseUrl}/zamowienie/${params.statusTokenForEmail}`
    : `${baseUrl}/`;

  if (params.event.type === 'payment.succeeded') {
    if (authoritativeAmountMinor !== undefined && authoritativeAmountMinor !== row.total_minor) {
      const stmts: D1PreparedStatement[] = [
        recordOutcome('amount_mismatch'),
        buildAuditStmt(db, {
          nowMs,
          actor: `webhook:${params.provider}`,
          action: 'payment.amount_mismatch',
          entityId: row.order_id,
          before: { totalMinor: row.total_minor },
          after: { receivedMinor: authoritativeAmountMinor },
        }),
      ];
      if (params.ownerAlertEmail) {
        stmts.push(
          buildEnqueueEmailStatement(db, {
            kind: 'owner_alert',
            toEmail: params.ownerAlertEmail,
            payload: {
              title: `Niezgodna kwota płatności: ${row.public_number}`,
              message: `Oczekiwano ${row.total_minor} gr, otrzymano ${authoritativeAmountMinor} gr.`,
              details: { orderId: row.order_id, eventId: params.event.eventId },
            },
            dedupeKey: `owner_amount_mismatch:${row.order_id}:${params.event.eventId}`,
            nowMs,
          }),
        );
      }
      await db.batch(stmts);
      return { outcome: 'amount_mismatch', orderId: row.order_id };
    }

    if (['paid', 'packed', 'shipped', 'delivered', 'refunded'].includes(row.order_status)) {
      await recordOutcome('already_paid').run();
      return { outcome: 'already_paid', orderId: row.order_id };
    }

    const paidPostStmts = (outcome: WebhookOutcome): D1PreparedStatement[] => {
      const list: D1PreparedStatement[] = [
        db
          .prepare("UPDATE payments SET status = 'succeeded', updated_at = ? WHERE id = ?")
          .bind(nowMs, row.payment_id),
        recordOutcome(outcome),
        buildAuditStmt(db, {
          nowMs,
          actor: `webhook:${params.provider}`,
          action: outcome === 'paid' ? 'order.paid' : 'order.late_paid_reacquired',
          entityId: row.order_id,
          before: { status: row.order_status },
          after: { status: 'paid', eventId: params.event.eventId },
        }),
        buildEnqueueEmailStatement(db, {
          kind: 'order_confirmation',
          toEmail: row.email,
          payload: {
            publicNumber: row.public_number,
            totalMinor: row.total_minor,
            statusUrl,
          },
          dedupeKey: `order_confirmation:${row.order_id}`,
          nowMs,
        }),
      ];
      if (params.ownerAlertEmail) {
        list.push(
          buildEnqueueEmailStatement(db, {
            kind: 'owner_alert',
            toEmail: params.ownerAlertEmail,
            payload: {
              title: `Nowe zamówienie: ${row.public_number}`,
              message: `Zamówienie ${row.public_number} zostało opłacone.`,
              details: { orderId: row.order_id, totalMinor: row.total_minor },
            },
            dedupeKey: `owner_new_order:${row.order_id}`,
            nowMs,
          }),
        );
      }
      return list;
    };

    // Normal path: active hold converts to paid atomically.
    if (row.order_status === 'pending_payment' && row.reservation_status === 'active') {
      const conv = await convertHoldToPaidOrder(db, {
        reservationId: row.reservation_id,
        orderId: row.order_id,
        paidAt: nowMs,
        postStatements: paidPostStmts('paid'),
      });
      if (conv.converted) {
        return { outcome: 'paid', orderId: row.order_id };
      }
    }

    // Late-payment path: hold expired/released -> try to re-acquire stock safely.
    const itemsRes = await db
      .prepare('SELECT variant_id, qty FROM order_items WHERE order_id = ?')
      .bind(row.order_id)
      .all<{ variant_id: string; qty: number }>();
    const items = (itemsRes.results ?? []).map((i) => ({ variantId: i.variant_id, qty: i.qty }));

    const reacquired = await reacquireStockForLatePayment(db, {
      orderId: row.order_id,
      items,
      paidAt: nowMs,
      postStatements: paidPostStmts('late_paid_reacquired'),
    });
    if (reacquired.acquired) {
      return { outcome: 'late_paid_reacquired', orderId: row.order_id };
    }

    // Stock exhausted: transition to refund_required and alert owner.
    const refundStmts: D1PreparedStatement[] = [
      db
        .prepare(
          `UPDATE orders
           SET status = 'refund_required'
           WHERE id = ? AND status IN ('expired', 'pending_payment')`,
        )
        .bind(row.order_id),
      db
        .prepare("UPDATE payments SET status = 'succeeded', updated_at = ? WHERE id = ?")
        .bind(nowMs, row.payment_id),
      recordOutcome('refund_required'),
      buildAuditStmt(db, {
        nowMs,
        actor: `webhook:${params.provider}`,
        action: 'order.refund_required',
        entityId: row.order_id,
        before: { status: row.order_status },
        after: { status: 'refund_required', eventId: params.event.eventId },
      }),
    ];
    if (params.ownerAlertEmail) {
      refundStmts.push(
        buildEnqueueEmailStatement(db, {
          kind: 'owner_alert',
          toEmail: params.ownerAlertEmail,
          payload: {
            title: `WYMAGANY ZWROT: ${row.public_number}`,
            message: `Późna płatność wpłynęła po wygaśnięciu rezerwacji, ale brak już wolnych sztuk.`,
            details: { orderId: row.order_id, totalMinor: row.total_minor },
          },
          dedupeKey: `owner_refund_required:${row.order_id}`,
          nowMs,
        }),
      );
    }
    await db.batch(refundStmts);
    return { outcome: 'refund_required', orderId: row.order_id };
  }

  if (params.event.type === 'payment.failed' || params.event.type === 'payment.expired') {
    const outcome: WebhookOutcome =
      params.event.type === 'payment.failed' ? 'payment_failed' : 'payment_expired';
    if (['paid', 'packed', 'shipped', 'delivered', 'refunded'].includes(row.order_status)) {
      await recordOutcome('ignored').run();
      return { outcome: 'ignored', orderId: row.order_id };
    }
    await db.batch([
      db
        .prepare('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?')
        .bind(params.event.type === 'payment.failed' ? 'failed' : 'expired', nowMs, row.payment_id),
      recordOutcome(outcome),
      buildAuditStmt(db, {
        nowMs,
        actor: `webhook:${params.provider}`,
        action: params.event.type,
        entityId: row.order_id,
        before: { status: row.order_status },
        after: { eventId: params.event.eventId },
      }),
    ]);
    return { outcome, orderId: row.order_id };
  }

  if (params.event.type === 'payment.refunded') {
    if (!['cancelled', 'refund_required'].includes(row.order_status)) {
      await recordOutcome('ignored').run();
      return { outcome: 'ignored', orderId: row.order_id };
    }
    await db.batch([
      db
        .prepare(
          "UPDATE orders SET status = 'refunded' WHERE id = ? AND status IN ('cancelled', 'refund_required')",
        )
        .bind(row.order_id),
      db
        .prepare("UPDATE payments SET status = 'refunded', updated_at = ? WHERE id = ?")
        .bind(nowMs, row.payment_id),
      recordOutcome('refunded'),
      buildAuditStmt(db, {
        nowMs,
        actor: `webhook:${params.provider}`,
        action: 'order.refunded',
        entityId: row.order_id,
        before: { status: row.order_status },
        after: { status: 'refunded', eventId: params.event.eventId },
      }),
      buildEnqueueEmailStatement(db, {
        kind: 'order_cancelled',
        toEmail: row.email,
        payload: {
          publicNumber: row.public_number,
          reason: 'Zwrot środków został zlecony.',
          statusUrl,
        },
        dedupeKey: `order_refunded:${row.order_id}`,
        nowMs,
      }),
    ]);
    return { outcome: 'refunded', orderId: row.order_id };
  }

  await recordOutcome('ignored').run();
  return { outcome: 'ignored', orderId: row.order_id };
}

/**
 * Transitions `paid -> packed` atomically with audit log.
 */
export async function markOrderPacked(
  db: D1Database,
  params: { orderId: string; actor: string; nowMs?: number },
): Promise<{ status: 'packed' }> {
  const nowMs = params.nowMs ?? Date.now();
  const res = await db.batch([
    db
      .prepare("UPDATE orders SET status = 'packed' WHERE id = ? AND status = 'paid'")
      .bind(params.orderId),
    buildAuditStmt(db, {
      nowMs,
      actor: params.actor,
      action: 'order.packed',
      entityId: params.orderId,
      before: { status: 'paid' },
      after: { status: 'packed' },
    }),
  ]);
  if (Number(res[0]?.meta?.changes ?? 0) !== 1) {
    throw new ApiError('VALIDATION_FAILED', 'Zamówienie nie jest w statusie „paid”.', 409);
  }
  return { status: 'packed' };
}

/**
 * Transitions `packed -> shipped`, saves tracking number, queues `order_shipped` email, and logs audit.
 */
export async function markOrderShipped(
  db: D1Database,
  params: {
    orderId: string;
    trackingNumber: string;
    siteUrl: string;
    actor: string;
    nowMs?: number;
  },
): Promise<{ status: 'shipped' }> {
  const nowMs = params.nowMs ?? Date.now();
  const tracking = params.trackingNumber.trim();
  if (tracking.length < 4 || tracking.length > 80) {
    throw new ApiError('VALIDATION_FAILED', 'Podaj poprawny numer przesyłki.', 400);
  }

  const order = await db
    .prepare('SELECT id, public_number, email, status FROM orders WHERE id = ? LIMIT 1')
    .bind(params.orderId)
    .first<{ id: string; public_number: string; email: string; status: string }>();

  if (!order) throw new ApiError('NOT_FOUND', 'Nie znaleziono zamówienia.', 404);
  if (order.status !== 'packed') {
    throw new ApiError('VALIDATION_FAILED', 'Zamówienie musi być najpierw spakowane.', 409);
  }

  await db.batch([
    db
      .prepare(
        "UPDATE orders SET status = 'shipped', tracking_number = ?, shipped_at = ? WHERE id = ? AND status = 'packed'",
      )
      .bind(tracking, nowMs, params.orderId),
    buildAuditStmt(db, {
      nowMs,
      actor: params.actor,
      action: 'order.shipped',
      entityId: params.orderId,
      before: { status: 'packed' },
      after: { status: 'shipped', trackingNumber: tracking },
    }),
    buildEnqueueEmailStatement(db, {
      kind: 'order_shipped',
      toEmail: order.email,
      payload: {
        publicNumber: order.public_number,
        trackingNumber: tracking,
        statusUrl: `${params.siteUrl.replace(/\/+$/, '')}/`,
      },
      dedupeKey: `order_shipped:${order.id}`,
      nowMs,
    }),
  ]);

  return { status: 'shipped' };
}

/**
 * Transitions `shipped -> delivered` (terminal state) atomically with audit log.
 */
export async function markOrderDelivered(
  db: D1Database,
  params: { orderId: string; actor: string; nowMs?: number },
): Promise<{ status: 'delivered' }> {
  const nowMs = params.nowMs ?? Date.now();
  const res = await db.batch([
    db
      .prepare("UPDATE orders SET status = 'delivered' WHERE id = ? AND status = 'shipped'")
      .bind(params.orderId),
    buildAuditStmt(db, {
      nowMs,
      actor: params.actor,
      action: 'order.delivered',
      entityId: params.orderId,
      before: { status: 'shipped' },
      after: { status: 'delivered' },
    }),
  ]);
  if (Number(res[0]?.meta?.changes ?? 0) !== 1) {
    throw new ApiError('VALIDATION_FAILED', 'Zamówienie nie jest w statusie „shipped”.', 409);
  }
  return { status: 'delivered' };
}

/**
 * Cancels an order as admin. For `paid`/`packed` orders:
 * - `restock: true` restores `available` (`sold -= qty`)
 * - `restock: false` (e.g. damaged item) keeps `available` unchanged (`sold -= qty; stock_adjustment -= qty`), preserving `I2` and `I4`.
 */
export async function cancelOrderByAdmin(
  db: D1Database,
  params: {
    orderId: string;
    restock: boolean;
    reason: string;
    siteUrl: string;
    actor: string;
    nowMs?: number;
  },
): Promise<{ status: 'cancelled' }> {
  const nowMs = params.nowMs ?? Date.now();
  const reason = params.reason.trim();
  if (!reason) {
    throw new ApiError('VALIDATION_FAILED', 'Wymagany jest powód anulowania.', 400);
  }

  const order = await db
    .prepare('SELECT id, public_number, email, status FROM orders WHERE id = ? LIMIT 1')
    .bind(params.orderId)
    .first<{ id: string; public_number: string; email: string; status: OrderStatus }>();

  if (!order) throw new ApiError('NOT_FOUND', 'Nie znaleziono zamówienia.', 404);

  const postStatements = [
    buildAuditStmt(db, {
      nowMs,
      actor: params.actor,
      action: 'order.cancelled',
      entityId: order.id,
      before: { status: order.status },
      after: { status: 'cancelled', restock: params.restock, reason },
    }),
    buildEnqueueEmailStatement(db, {
      kind: 'order_cancelled',
      toEmail: order.email,
      payload: {
        publicNumber: order.public_number,
        reason,
        statusUrl: `${params.siteUrl.replace(/\/+$/, '')}/`,
      },
      dedupeKey: `order_cancelled:${order.id}`,
      nowMs,
    }),
  ];

  if (order.status === 'pending_payment') {
    await db.batch([
      db
        .prepare(
          "UPDATE orders SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'pending_payment'",
        )
        .bind(nowMs, order.id),
      ...postStatements,
    ]);
    return { status: 'cancelled' };
  }

  if (order.status === 'paid' || order.status === 'packed') {
    const itemsRes = await db
      .prepare('SELECT variant_id, qty FROM order_items WHERE order_id = ?')
      .bind(order.id)
      .all<{ variant_id: string; qty: number }>();
    const items = (itemsRes.results ?? []).map((i) => ({ variantId: i.variant_id, qty: i.qty }));

    const result = await cancelPaidOrderWithStock(db, {
      orderId: order.id,
      items,
      restock: params.restock,
      cancelledAt: nowMs,
      postStatements,
    });
    if (!result.cancelled) {
      throw new ApiError('VALIDATION_FAILED', 'Nie udało się anulować zamówienia.', 409);
    }
    return { status: 'cancelled' };
  }

  throw new ApiError(
    'VALIDATION_FAILED',
    `Nie można anulować zamówienia w statusie „${order.status}”.`,
    409,
  );
}

/**
 * Transitions `cancelled | refund_required -> refunded` (terminal state) with audit & email.
 * When `paymentProvider` is supplied and the order has a succeeded Stripe payment, issues a provider refund first.
 */
export async function markOrderRefunded(
  db: D1Database,
  params: {
    orderId: string;
    siteUrl: string;
    actor: string;
    paymentProvider?: PaymentProvider;
    nowMs?: number;
  },
): Promise<{ status: 'refunded'; refundRef?: string }> {
  const nowMs = params.nowMs ?? Date.now();
  const order = await db
    .prepare(
      'SELECT id, public_number, email, status, total_minor FROM orders WHERE id = ? LIMIT 1',
    )
    .bind(params.orderId)
    .first<{
      id: string;
      public_number: string;
      email: string;
      status: OrderStatus;
      total_minor: number;
    }>();

  if (!order) throw new ApiError('NOT_FOUND', 'Nie znaleziono zamówienia.', 404);
  if (!['cancelled', 'refund_required'].includes(order.status)) {
    throw new ApiError(
      'VALIDATION_FAILED',
      'Zwrot możliwy tylko dla zamówień anulowanych lub wymagających zwrotu.',
      409,
    );
  }

  let refundRef: string | undefined;
  if (params.paymentProvider) {
    const paymentRow = await db
      .prepare(
        `SELECT provider, provider_ref
         FROM payments
         WHERE order_id = ? AND status = 'succeeded'
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .bind(order.id)
      .first<{ provider: string; provider_ref: string }>();

    if (paymentRow && paymentRow.provider === 'stripe') {
      const refund = await params.paymentProvider.refund(
        paymentRow.provider_ref,
        order.total_minor,
      );
      refundRef = refund.refundRef;
    }
  }

  await db.batch([
    db
      .prepare(
        "UPDATE orders SET status = 'refunded' WHERE id = ? AND status IN ('cancelled', 'refund_required')",
      )
      .bind(order.id),
    db
      .prepare("UPDATE payments SET status = 'refunded', updated_at = ? WHERE order_id = ?")
      .bind(nowMs, order.id),
    buildAuditStmt(db, {
      nowMs,
      actor: params.actor,
      action: 'order.refunded',
      entityId: order.id,
      before: { status: order.status },
      after: refundRef ? { status: 'refunded', refundRef } : { status: 'refunded' },
    }),
    buildEnqueueEmailStatement(db, {
      kind: 'order_cancelled',
      toEmail: order.email,
      payload: {
        publicNumber: order.public_number,
        reason: 'Zwrot środków został wykonany.',
        statusUrl: `${params.siteUrl.replace(/\/+$/, '')}/`,
      },
      dedupeKey: `order_refunded:${order.id}`,
      nowMs,
    }),
  ]);

  return refundRef ? { status: 'refunded', refundRef } : { status: 'refunded' };
}

export interface PublicOrderView {
  publicNumber: string;
  status: OrderStatus;
  createdAt: number;
  paidAt: number | null;
  shippedAt: number | null;
  cancelledAt: number | null;
  trackingNumber: string | null;
  maskedName: string;
  maskedEmail: string;
  maskedPhone: string;
  shippingSummary: string;
  subtotalMinor: number;
  shippingMinor: number;
  totalMinor: number;
  currency: string;
  items: Array<{
    sku: string;
    title: string;
    label: string;
    unitPriceMinor: number;
    qty: number;
    lineTotalMinor: number;
  }>;
}

/**
 * Looks up a buyer's order by 128-bit secret token (SHA-256 hashed) and returns masked PII only.
 */
export async function getPublicOrderByToken(
  db: D1Database,
  rawToken: string,
): Promise<PublicOrderView | null> {
  const token = rawToken.trim();
  if (token.length < 16 || token.length > 128) return null;

  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT id, public_number, status, email, full_name, phone, shipping_method, shipping_data,
              subtotal_minor, shipping_minor, total_minor, currency, tracking_number,
              created_at, paid_at, shipped_at, cancelled_at
       FROM orders
       WHERE access_token_hash = ?
       LIMIT 1`,
    )
    .bind(tokenHash)
    .first<{
      id: string;
      public_number: string;
      status: OrderStatus;
      email: string;
      full_name: string;
      phone: string;
      shipping_method: string;
      shipping_data: string;
      subtotal_minor: number;
      shipping_minor: number;
      total_minor: number;
      currency: string;
      tracking_number: string | null;
      created_at: number;
      paid_at: number | null;
      shipped_at: number | null;
      cancelled_at: number | null;
    }>();

  if (!row) return null;

  const itemsRes = await db
    .prepare(
      `SELECT sku, title_snapshot, label_snapshot, unit_price_minor, qty
       FROM order_items
       WHERE order_id = ?
       ORDER BY sku ASC`,
    )
    .bind(row.id)
    .all<{
      sku: string;
      title_snapshot: string;
      label_snapshot: string;
      unit_price_minor: number;
      qty: number;
    }>();

  return {
    publicNumber: row.public_number,
    status: row.status,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    shippedAt: row.shipped_at,
    cancelledAt: row.cancelled_at,
    trackingNumber: row.tracking_number,
    maskedName: maskFullName(row.full_name),
    maskedEmail: maskEmail(row.email),
    maskedPhone: maskPhone(row.phone),
    shippingSummary: maskShippingSummary(row.shipping_method, row.shipping_data),
    subtotalMinor: row.subtotal_minor,
    shippingMinor: row.shipping_minor,
    totalMinor: row.total_minor,
    currency: row.currency,
    items: (itemsRes.results ?? []).map((item) => ({
      sku: item.sku,
      title: item.title_snapshot,
      label: item.label_snapshot,
      unitPriceMinor: item.unit_price_minor,
      qty: item.qty,
      lineTotalMinor: item.unit_price_minor * item.qty,
    })),
  };
}
