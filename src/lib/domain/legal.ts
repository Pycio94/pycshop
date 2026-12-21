export const LEGAL_CONSENT_VERSION = '2026-12-21-v1';

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Automated retention schedule (Gate G3 / SPEC.md §5.8).
 * - Terminal orders keep aggregate accounting rows (status + order_items) so I4 stays intact,
 *   while buyer PII is anonymized in place after 6 years (5 full Polish tax years).
 * - Unreferenced expired/released holds are purged after 30 days.
 */
export const RETENTION_DAYS = {
  orderPiiAnonymize: 2190,
  unreferencedReservation: 30,
  sentEmailOutbox: 30,
  deadLetterEmailOutbox: 90,
  pendingWaitlist: 7,
  unsubscribedWaitlist: 30,
  paymentEvents: 180,
  auditLog: 730,
} as const;

export const ANONYMIZED_EMAIL = 'anonymized@invalid';
export const ANONYMIZED_NAME = 'Zanonimizowano';
export const ANONYMIZED_PHONE = '000000000';

export interface DataRetentionResult {
  ordersAnonymized: number;
  reservationsDeleted: number;
  outboxDeleted: number;
  unsubscribedDeleted: number;
  paymentEventsDeleted: number;
  auditDeleted: number;
}

/**
 * Runs daily automated data-retention cleanup (invoked at 03:00 UTC from scheduled.ts).
 * Never mutates `variants.sold` or `variants.reserved` and preserves `order_items` for invariant `I4`.
 */
export async function runDataRetentionCleanup(
  db: D1Database,
  nowMs = Date.now(),
): Promise<DataRetentionResult> {
  const orderCutoff = nowMs - RETENTION_DAYS.orderPiiAnonymize * DAY_MS;
  const reservationCutoff = nowMs - RETENTION_DAYS.unreferencedReservation * DAY_MS;
  const sentOutboxCutoff = nowMs - RETENTION_DAYS.sentEmailOutbox * DAY_MS;
  const deadLetterCutoff = nowMs - RETENTION_DAYS.deadLetterEmailOutbox * DAY_MS;
  const unsubscribedCutoff = nowMs - RETENTION_DAYS.unsubscribedWaitlist * DAY_MS;
  const paymentEventsCutoff = nowMs - RETENTION_DAYS.paymentEvents * DAY_MS;
  const auditCutoff = nowMs - RETENTION_DAYS.auditLog * DAY_MS;

  const ordersRes = await db
    .prepare(
      `UPDATE orders
       SET email = ?, full_name = ?, phone = ?, shipping_data = '{}', billing_data = NULL, notes = NULL
       WHERE status IN ('delivered', 'cancelled', 'expired', 'refunded')
         AND created_at < ?
         AND email != ?`,
    )
    .bind(ANONYMIZED_EMAIL, ANONYMIZED_NAME, ANONYMIZED_PHONE, orderCutoff, ANONYMIZED_EMAIL)
    .run();

  const [, reservationsDelRes] = await db.batch([
    db
      .prepare(
        `DELETE FROM reservation_items
         WHERE reservation_id IN (
           SELECT r.id FROM reservations r
           WHERE r.status IN ('expired', 'released')
             AND r.created_at < ?
             AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.reservation_id = r.id)
         )`,
      )
      .bind(reservationCutoff),
    db
      .prepare(
        `DELETE FROM reservations
         WHERE status IN ('expired', 'released')
           AND created_at < ?
           AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.reservation_id = reservations.id)`,
      )
      .bind(reservationCutoff),
  ]);

  const outboxRes = await db
    .prepare(
      `DELETE FROM email_outbox
       WHERE (status = 'sent' AND created_at < ?)
          OR (status = 'dead_letter' AND created_at < ?)`,
    )
    .bind(sentOutboxCutoff, deadLetterCutoff)
    .run();

  const unsubRes = await db
    .prepare(
      `DELETE FROM waitlist_subscribers
       WHERE status = 'unsubscribed'
         AND COALESCE(unsubscribed_at, created_at) < ?`,
    )
    .bind(unsubscribedCutoff)
    .run();

  const paymentEventsRes = await db
    .prepare('DELETE FROM payment_events WHERE received_at < ?')
    .bind(paymentEventsCutoff)
    .run();

  const auditRes = await db.prepare('DELETE FROM audit_log WHERE at < ?').bind(auditCutoff).run();

  return {
    ordersAnonymized: Number(ordersRes.meta?.changes ?? 0),
    reservationsDeleted: Number(reservationsDelRes?.meta?.changes ?? 0),
    outboxDeleted: Number(outboxRes.meta?.changes ?? 0),
    unsubscribedDeleted: Number(unsubRes.meta?.changes ?? 0),
    paymentEventsDeleted: Number(paymentEventsRes.meta?.changes ?? 0),
    auditDeleted: Number(auditRes.meta?.changes ?? 0),
  };
}
