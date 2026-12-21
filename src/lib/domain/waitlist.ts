import { ApiError } from '../http/error-format';
import { generateRandomToken, hmacSha256Hex, sha256Hex } from '../security/hmac';
import { buildEnqueueEmailStatement } from './email-outbox';
import { generateUlid } from './inventory';
import { LEGAL_CONSENT_VERSION, RETENTION_DAYS, DAY_MS } from './legal';

export const WAITLIST_CONSENT_VERSION = LEGAL_CONSENT_VERSION;
export const CONFIRM_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
export const CONFIRM_THROTTLE_MS = 10 * 60 * 1000;
export const PENDING_CLEANUP_TTL_MS = RETENTION_DAYS.pendingWaitlist * DAY_MS;

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Generates a stateless HMAC-signed unsubscribe token (`<subscriberId>.<mac>`),
 * allowing cron drop-alerts to embed unforgeable links without storing plaintext tokens.
 */
export async function createUnsubscribeToken(
  secret: string,
  subscriberId: string,
): Promise<string> {
  const mac = await hmacSha256Hex(secret, `unsub:${subscriberId}`);
  return `${subscriberId}.${mac}`;
}

/**
 * Verifies a signed unsubscribe token in constant time and returns the subscriber id or `null`.
 */
export async function verifyUnsubscribeToken(
  secret: string,
  token: string,
): Promise<string | null> {
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return null;

  const subscriberId = trimmed.slice(0, dotIdx);
  const providedMac = trimmed.slice(dotIdx + 1);
  if (subscriberId.length < 4 || subscriberId.length > 64 || providedMac.length !== 64) {
    return null;
  }

  const expectedMac = await hmacSha256Hex(secret, `unsub:${subscriberId}`);
  return constantTimeEqual(providedMac, expectedMac) ? subscriberId : null;
}

export function normalizeWaitlistEmail(email: string): string {
  return email.trim().toLowerCase();
}

interface ExistingSubscriberRow {
  id: string;
  status: 'pending' | 'confirmed' | 'unsubscribed';
  confirm_token_hash: string | null;
  confirm_token_expires_at: number | null;
}

/**
 * Subscribes an email to the double opt-in waitlist.
 * Always returns `{ accepted: true }` to prevent email enumeration (SPEC.md §4.3).
 * Throttles confirmation emails to once per 10 minutes via `email_outbox.dedupe_key`.
 */
export async function subscribeWaitlist(
  db: D1Database,
  input: {
    email: string;
    source?: string;
    siteUrl: string;
    unsubscribeSecret: string;
    nowMs?: number;
  },
): Promise<{ accepted: true }> {
  const nowMs = input.nowMs ?? Date.now();
  const emailNormalized = normalizeWaitlistEmail(input.email);
  const source = (input.source ?? 'home').trim().slice(0, 64) || 'home';
  const baseUrl = input.siteUrl.replace(/\/+$/, '');

  const existing = await db
    .prepare(
      'SELECT id, status, confirm_token_hash, confirm_token_expires_at FROM waitlist_subscribers WHERE email_normalized = ? LIMIT 1',
    )
    .bind(emailNormalized)
    .first<ExistingSubscriberRow>();

  // Uniform response for already-confirmed subscribers (no extra email sent).
  if (existing?.status === 'confirmed') {
    return { accepted: true };
  }

  const subscriberId = existing?.id ?? generateUlid(nowMs);
  const throttleBucket = Math.floor(nowMs / CONFIRM_THROTTLE_MS);
  const dedupeKey = `waitlist_confirm:${subscriberId}:${throttleBucket}`;

  // Do not rotate an active pending token inside the same 10-minute throttle window,
  // otherwise the already-sent confirmation link would be invalidated.
  if (
    existing?.status === 'pending' &&
    existing.confirm_token_hash &&
    existing.confirm_token_expires_at !== null &&
    existing.confirm_token_expires_at > nowMs
  ) {
    const recentEmail = await db
      .prepare('SELECT 1 AS hit FROM email_outbox WHERE dedupe_key = ? LIMIT 1')
      .bind(dedupeKey)
      .first<{ hit: number }>();
    if (recentEmail) {
      return { accepted: true };
    }
  }

  const confirmToken = generateRandomToken(16);
  const confirmTokenHash = await sha256Hex(confirmToken);
  const confirmExpiresAt = nowMs + CONFIRM_TOKEN_TTL_MS;
  const unsubToken = await createUnsubscribeToken(input.unsubscribeSecret, subscriberId);
  const unsubTokenHash = await sha256Hex(unsubToken);

  const confirmUrl = `${baseUrl}/lista/potwierdz?token=${encodeURIComponent(confirmToken)}`;

  const upsertStmt = existing
    ? db
        .prepare(
          `UPDATE waitlist_subscribers
           SET status = 'pending',
               confirm_token_hash = ?,
               confirm_token_expires_at = ?,
               unsubscribe_token_hash = ?,
               unsubscribed_at = NULL,
               consent_version = ?,
               source = ?
           WHERE id = ? AND status != 'confirmed'`,
        )
        .bind(
          confirmTokenHash,
          confirmExpiresAt,
          unsubTokenHash,
          WAITLIST_CONSENT_VERSION,
          source,
          subscriberId,
        )
    : db
        .prepare(
          `INSERT INTO waitlist_subscribers
             (id, email_normalized, status, confirm_token_hash, confirm_token_expires_at, unsubscribe_token_hash, created_at, consent_version, source)
           VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          subscriberId,
          emailNormalized,
          confirmTokenHash,
          confirmExpiresAt,
          unsubTokenHash,
          nowMs,
          WAITLIST_CONSENT_VERSION,
          source,
        );

  const enqueueStmt = buildEnqueueEmailStatement(db, {
    kind: 'waitlist_confirm',
    toEmail: emailNormalized,
    payload: {
      confirmUrl,
      expiresHours: Math.round(CONFIRM_TOKEN_TTL_MS / 3_600_000),
    },
    dedupeKey,
    nowMs,
  });

  await db.batch([upsertStmt, enqueueStmt]);
  return { accepted: true };
}

/**
 * Confirms a pending waitlist subscription using a button-submitted token (never GET).
 */
export async function confirmWaitlistSubscription(
  db: D1Database,
  input: { token: string; nowMs?: number },
): Promise<{ ok: true; status: 'confirmed' }> {
  const nowMs = input.nowMs ?? Date.now();
  const token = input.token.trim();
  if (token.length < 16 || token.length > 128) {
    throw new ApiError(
      'VALIDATION_FAILED',
      'Link potwierdzający jest nieprawidłowy lub wygasł.',
      400,
    );
  }

  const tokenHash = await sha256Hex(token);
  const res = await db
    .prepare(
      `UPDATE waitlist_subscribers
       SET status = 'confirmed',
           confirmed_at = ?,
           confirm_token_hash = NULL,
           confirm_token_expires_at = NULL,
           unsubscribed_at = NULL
       WHERE confirm_token_hash = ?
         AND status = 'pending'
         AND confirm_token_expires_at IS NOT NULL
         AND confirm_token_expires_at > ?`,
    )
    .bind(nowMs, tokenHash, nowMs)
    .run();

  if (Number(res.meta?.changes ?? 0) !== 1) {
    throw new ApiError(
      'VALIDATION_FAILED',
      'Link potwierdzający jest nieprawidłowy lub wygasł.',
      400,
    );
  }

  return { ok: true, status: 'confirmed' };
}

/**
 * Unsubscribes a subscriber via HMAC-signed token (button POST or RFC 8058 one-click POST).
 */
export async function unsubscribeWaitlistSubscription(
  db: D1Database,
  input: { token: string; unsubscribeSecret: string; nowMs?: number },
): Promise<{ ok: true; status: 'unsubscribed' }> {
  const nowMs = input.nowMs ?? Date.now();
  const token = input.token.trim();
  if (token.length < 16 || token.length > 200) {
    throw new ApiError('VALIDATION_FAILED', 'Link wypisu jest nieprawidłowy.', 400);
  }

  const verifiedId = await verifyUnsubscribeToken(input.unsubscribeSecret, token);
  let res: D1Result;

  if (verifiedId) {
    res = await db
      .prepare(
        `UPDATE waitlist_subscribers
         SET status = 'unsubscribed',
             unsubscribed_at = ?,
             confirm_token_hash = NULL,
             confirm_token_expires_at = NULL
         WHERE id = ?`,
      )
      .bind(nowMs, verifiedId)
      .run();
  } else {
    const tokenHash = await sha256Hex(token);
    res = await db
      .prepare(
        `UPDATE waitlist_subscribers
         SET status = 'unsubscribed',
             unsubscribed_at = ?,
             confirm_token_hash = NULL,
             confirm_token_expires_at = NULL
         WHERE unsubscribe_token_hash = ?`,
      )
      .bind(nowMs, tokenHash)
      .run();
  }

  if (Number(res.meta?.changes ?? 0) !== 1) {
    throw new ApiError('VALIDATION_FAILED', 'Link wypisu jest nieprawidłowy.', 400);
  }

  return { ok: true, status: 'unsubscribed' };
}

interface DueDropRow {
  id: string;
  title: string;
}

interface ConfirmedSubscriberRow {
  id: string;
  email_normalized: string;
}

/**
 * Finds drops whose `announce_at <= nowMs` and have not been announced yet,
 * marks `announced_at` atomically, and queues `drop_alert` emails for all confirmed subscribers.
 */
export async function enqueueScheduledDropAlerts(
  db: D1Database,
  input: { siteUrl: string; unsubscribeSecret: string; nowMs?: number },
): Promise<{ dropsAnnounced: number; alertsQueued: number }> {
  const nowMs = input.nowMs ?? Date.now();
  const baseUrl = input.siteUrl.replace(/\/+$/, '');

  const dueDrops = await db
    .prepare(
      `SELECT id, title
       FROM drops
       WHERE announce_at IS NOT NULL
         AND announce_at <= ?
         AND announced_at IS NULL
         AND closed_early_at IS NULL
         AND (closes_at IS NULL OR closes_at > ?)
       ORDER BY announce_at ASC
       LIMIT 3`,
    )
    .bind(nowMs, nowMs)
    .all<DueDropRow>();

  const drops = dueDrops.results ?? [];
  if (drops.length === 0) {
    return { dropsAnnounced: 0, alertsQueued: 0 };
  }

  let dropsAnnounced = 0;
  let alertsQueued = 0;

  for (const drop of drops) {
    const claim = await db
      .prepare('UPDATE drops SET announced_at = ? WHERE id = ? AND announced_at IS NULL')
      .bind(nowMs, drop.id)
      .run();

    if (Number(claim.meta?.changes ?? 0) !== 1) continue;
    dropsAnnounced += 1;

    const subsRes = await db
      .prepare(
        "SELECT id, email_normalized FROM waitlist_subscribers WHERE status = 'confirmed' ORDER BY created_at ASC",
      )
      .all<ConfirmedSubscriberRow>();

    const subscribers = subsRes.results ?? [];
    if (subscribers.length === 0) continue;

    const statements: D1PreparedStatement[] = [];
    for (const sub of subscribers) {
      const unsubToken = await createUnsubscribeToken(input.unsubscribeSecret, sub.id);
      const encoded = encodeURIComponent(unsubToken);
      statements.push(
        buildEnqueueEmailStatement(db, {
          kind: 'drop_alert',
          toEmail: sub.email_normalized,
          payload: {
            dropTitle: drop.title,
            dropUrl: `${baseUrl}/`,
            unsubscribeUrl: `${baseUrl}/lista/wypisz?token=${encoded}`,
            unsubscribeApiUrl: `${baseUrl}/api/v1/waitlist/unsubscribe?token=${encoded}`,
          },
          dedupeKey: `drop_alert:${drop.id}:${sub.id}`,
          nowMs,
        }),
      );
    }

    // D1 batches stay small and atomic; chunk at 50 statements per call.
    for (let i = 0; i < statements.length; i += 50) {
      const results = await db.batch(statements.slice(i, i + 50));
      for (const r of results) {
        if (Number(r.meta?.changes ?? 0) === 1) alertsQueued += 1;
      }
    }
  }

  return { dropsAnnounced, alertsQueued };
}

/**
 * Deletes stale unconfirmed `pending` waitlist rows older than 7 days (SPEC.md §3.8 daily cleanup).
 */
export async function cleanupStalePendingSubscribers(
  db: D1Database,
  nowMs = Date.now(),
): Promise<{ deletedCount: number }> {
  const cutoff = nowMs - PENDING_CLEANUP_TTL_MS;
  const res = await db
    .prepare("DELETE FROM waitlist_subscribers WHERE status = 'pending' AND created_at < ?")
    .bind(cutoff)
    .run();
  return { deletedCount: Number(res.meta?.changes ?? 0) };
}
