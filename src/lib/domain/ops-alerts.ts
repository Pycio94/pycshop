import { DAY_MS } from './legal';

export const HOLD_EXPIRY_WINDOW_MS = 60 * 60 * 1000;
export const HOLD_EXPIRY_MIN_SAMPLE = 10;
export const HOLD_EXPIRY_ALERT_RATIO = 0.7;

export const RESEND_DAILY_CAP = 100;
export const RESEND_MONTHLY_CAP = 3000;
export const FREE_TIER_WARNING_RATIO = 0.7;

export interface HoldExpiryRateReport {
  total: number;
  expired: number;
  ratio: number;
  triggered: boolean;
}

export interface FreeTierUsageReport {
  dailySent: number;
  dailyCap: number;
  monthlySent: number;
  monthlyCap: number;
  confirmedWaitlist: number;
  ordersTotal: number;
  auditRows: number;
  warnings: string[];
  triggered: boolean;
}

/**
 * Checks whether an unusually high share of recent holds expired unpaid (SPEC.md §6.4).
 * Triggers only when at least `10` holds were created in the last 60 minutes and `>= 70%` expired.
 */
export async function evaluateHoldExpiryRate(
  db: D1Database,
  nowMs = Date.now(),
): Promise<HoldExpiryRateReport> {
  const sinceMs = nowMs - HOLD_EXPIRY_WINDOW_MS;
  const row = await db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) AS expired
       FROM reservations
       WHERE created_at >= ? AND created_at <= ?`,
    )
    .bind(sinceMs, nowMs)
    .first<{ total: number | null; expired: number | null }>();

  const total = Number(row?.total ?? 0);
  const expired = Number(row?.expired ?? 0);
  const ratio = total > 0 ? expired / total : 0;

  return {
    total,
    expired,
    ratio,
    triggered: total >= HOLD_EXPIRY_MIN_SAMPLE && ratio >= HOLD_EXPIRY_ALERT_RATIO,
  };
}

/**
 * Evaluates free-tier usage against Resend Free (100/day, 3,000/mo) and logs warnings
 * whenever usage reaches or exceeds 70% (SPEC.md §6.4 weekly check).
 */
export async function evaluateFreeTierUsage(
  db: D1Database,
  nowMs = Date.now(),
): Promise<FreeTierUsageReport> {
  const dayAgo = nowMs - DAY_MS;
  const monthAgo = nowMs - 30 * DAY_MS;

  const [emailRow, wlRow, ordersRow, auditRow] = await Promise.all([
    db
      .prepare(
        `SELECT
           SUM(CASE WHEN sent_at >= ? THEN 1 ELSE 0 END) AS daily_sent,
           SUM(CASE WHEN sent_at >= ? THEN 1 ELSE 0 END) AS monthly_sent
         FROM email_outbox
         WHERE status = 'sent' AND sent_at IS NOT NULL`,
      )
      .bind(dayAgo, monthAgo)
      .first<{ daily_sent: number | null; monthly_sent: number | null }>(),
    db
      .prepare("SELECT COUNT(*) AS cnt FROM waitlist_subscribers WHERE status = 'confirmed'")
      .first<{ cnt: number | null }>(),
    db.prepare('SELECT COUNT(*) AS cnt FROM orders').first<{ cnt: number | null }>(),
    db.prepare('SELECT COUNT(*) AS cnt FROM audit_log').first<{ cnt: number | null }>(),
  ]);

  const dailySent = Number(emailRow?.daily_sent ?? 0);
  const monthlySent = Number(emailRow?.monthly_sent ?? 0);
  const confirmedWaitlist = Number(wlRow?.cnt ?? 0);
  const ordersTotal = Number(ordersRow?.cnt ?? 0);
  const auditRows = Number(auditRow?.cnt ?? 0);

  const warnings: string[] = [];
  if (dailySent >= Math.ceil(RESEND_DAILY_CAP * FREE_TIER_WARNING_RATIO)) {
    warnings.push(`Wysyłka dzienna e-mail: ${dailySent}/${RESEND_DAILY_CAP} (>= 70%).`);
  }
  if (monthlySent >= Math.ceil(RESEND_MONTHLY_CAP * FREE_TIER_WARNING_RATIO)) {
    warnings.push(`Wysyłka miesięczna e-mail: ${monthlySent}/${RESEND_MONTHLY_CAP} (>= 70%).`);
  }
  if (confirmedWaitlist >= Math.ceil(RESEND_DAILY_CAP * FREE_TIER_WARNING_RATIO)) {
    warnings.push(
      `Lista oczekujących: ${confirmedWaitlist} potwierdzonych vs limit dzienny ${RESEND_DAILY_CAP} (>= 70%).`,
    );
  }

  return {
    dailySent,
    dailyCap: RESEND_DAILY_CAP,
    monthlySent,
    monthlyCap: RESEND_MONTHLY_CAP,
    confirmedWaitlist,
    ordersTotal,
    auditRows,
    warnings,
    triggered: warnings.length > 0,
  };
}
