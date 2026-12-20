import type { EmailMessage, EmailProvider, EmailSendResult } from '../adapters/email/types';
import { renderOutboxEmail, type EmailKind } from '../email/templates/index';
import { sendSecondaryOwnerAlert } from '../http/alerts';
import { logWarn } from '../http/logger';
import { generateUlid } from './inventory';

/** Retry backoff schedule after attempt 1, 2, 3 failures: 1m -> 5m -> 30m (dead-letter on attempt 4). */
export const OUTBOX_BACKOFF_MS = [60_000, 300_000, 1_800_000] as const;
export const OUTBOX_MAX_ATTEMPTS = 4;
export const OUTBOX_STALE_LOCK_MS = 5 * 60_000;
export const OUTBOX_BATCH_LIMIT = 50;

export interface EnqueueEmailInput {
  id?: string;
  kind: EmailKind;
  toEmail: string;
  payload: Record<string, unknown>;
  dedupeKey: string;
  nextAttemptAt?: number;
  nowMs?: number;
}

interface OutboxRow {
  id: string;
  kind: string;
  to_email: string;
  payload: string;
  status: string;
  attempts: number;
  next_attempt_at: number;
  dedupe_key: string;
}

export interface ProcessOutboxResult {
  claimed: number;
  sent: number;
  retried: number;
  deadLettered: number;
}

/**
 * Builds an idempotent `INSERT OR IGNORE` statement so callers can atomically
 * enqueue emails inside the same `db.batch()` as a domain state change.
 */
export function buildEnqueueEmailStatement(
  db: D1Database,
  input: EnqueueEmailInput,
): D1PreparedStatement {
  const nowMs = input.nowMs ?? Date.now();
  const id = input.id ?? generateUlid(nowMs);
  const nextAttemptAt = input.nextAttemptAt ?? nowMs;

  return db
    .prepare(
      `INSERT OR IGNORE INTO email_outbox
         (id, kind, to_email, payload, status, attempts, next_attempt_at, dedupe_key, created_at)
       VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?)`,
    )
    .bind(
      id,
      input.kind,
      input.toEmail.trim().toLowerCase(),
      JSON.stringify(input.payload),
      nextAttemptAt,
      input.dedupeKey,
      nowMs,
    );
}

/**
 * Enqueues a single email idempotently by `dedupeKey`.
 */
export async function enqueueEmail(
  db: D1Database,
  input: EnqueueEmailInput,
): Promise<{ enqueued: boolean }> {
  const res = await buildEnqueueEmailStatement(db, input).run();
  return { enqueued: Number(res.meta?.changes ?? 0) === 1 };
}

/**
 * Recovers stale `sending` locks, atomically claims due outbox rows, dispatches
 * through `EmailProvider` (single or `/emails/batch`), applies backoff retries,
 * and triggers a secondary non-email owner alert when a row dead-letters.
 */
export async function processEmailOutbox(
  db: D1Database,
  options: {
    provider: EmailProvider;
    from: string;
    replyTo?: string;
    environment: string;
    sentryDsn?: string;
    ownerAlertWebhookUrl?: string;
    alertFetchImpl?: typeof fetch;
    waitUntil?: (promise: Promise<unknown>) => void;
    nowMs?: number;
    limit?: number;
  },
): Promise<ProcessOutboxResult> {
  const nowMs = options.nowMs ?? Date.now();
  const limit = Math.min(options.limit ?? OUTBOX_BATCH_LIMIT, 100);
  const staleBefore = nowMs - OUTBOX_STALE_LOCK_MS;

  // Recover rows left in 'sending' by a crashed invocation.
  await db
    .prepare(
      `UPDATE email_outbox
       SET status = 'pending'
       WHERE status = 'sending' AND next_attempt_at <= ?`,
    )
    .bind(staleBefore)
    .run();

  const dueRes = await db
    .prepare(
      `SELECT id, kind, to_email, payload, status, attempts, next_attempt_at, dedupe_key
       FROM email_outbox
       WHERE status = 'pending' AND next_attempt_at <= ?
       ORDER BY next_attempt_at ASC, created_at ASC
       LIMIT ?`,
    )
    .bind(nowMs, limit)
    .all<OutboxRow>();

  const candidates = dueRes.results ?? [];
  if (candidates.length === 0) {
    return { claimed: 0, sent: 0, retried: 0, deadLettered: 0 };
  }

  // Atomically lock each row with status = 'sending' so concurrent ticks cannot double-send.
  const claimResults = await db.batch(
    candidates.map((row) =>
      db
        .prepare(
          `UPDATE email_outbox
           SET status = 'sending', next_attempt_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .bind(nowMs, row.id),
    ),
  );

  const claimed: OutboxRow[] = [];
  for (let i = 0; i < candidates.length; i++) {
    if (Number(claimResults[i]?.meta?.changes ?? 0) === 1) {
      claimed.push(candidates[i]);
    }
  }

  if (claimed.length === 0) {
    return { claimed: 0, sent: 0, retried: 0, deadLettered: 0 };
  }

  const readyRows: OutboxRow[] = [];
  const messages: EmailMessage[] = [];
  const updates: D1PreparedStatement[] = [];
  const deadLetters: Array<{ id: string; kind: string; attempts: number; error: string }> = [];

  let sent = 0;
  let retried = 0;
  let deadLettered = 0;

  for (const row of claimed) {
    try {
      const rendered = renderOutboxEmail(row.kind, row.payload);
      readyRows.push(row);
      messages.push({
        to: row.to_email,
        from: options.from,
        replyTo: options.replyTo,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        headers: rendered.headers,
        idempotencyKey: row.dedupe_key,
        tags: [{ name: 'kind', value: row.kind }],
      });
    } catch (renderError) {
      const errMsg = renderError instanceof Error ? renderError.message : String(renderError);
      const nextAttempts = row.attempts + 1;
      deadLettered += 1;
      deadLetters.push({ id: row.id, kind: row.kind, attempts: nextAttempts, error: errMsg });
      updates.push(
        db
          .prepare(
            `UPDATE email_outbox
             SET status = 'dead_letter', attempts = ?, error = ?
             WHERE id = ?`,
          )
          .bind(nextAttempts, errMsg.slice(0, 500), row.id),
      );
    }
  }

  let sendResults: EmailSendResult[] = [];
  if (messages.length === 1) {
    sendResults = [await options.provider.send(messages[0])];
  } else if (messages.length > 1) {
    sendResults = await options.provider.sendBatch(messages);
  }

  for (let i = 0; i < readyRows.length; i++) {
    const row = readyRows[i];
    const result = sendResults[i] ?? {
      ok: false,
      provider: options.provider.name,
      error: 'Missing provider result',
      retryable: true,
    };
    const nextAttempts = row.attempts + 1;

    if (result.ok) {
      sent += 1;
      updates.push(
        db
          .prepare(
            `UPDATE email_outbox
             SET status = 'sent', attempts = ?, sent_at = ?, error = NULL
             WHERE id = ?`,
          )
          .bind(nextAttempts, nowMs, row.id),
      );
      continue;
    }

    const errMsg = (result.error ?? 'Unknown send error').slice(0, 500);
    const shouldDeadLetter = result.retryable === false || nextAttempts >= OUTBOX_MAX_ATTEMPTS;

    if (shouldDeadLetter) {
      deadLettered += 1;
      deadLetters.push({ id: row.id, kind: row.kind, attempts: nextAttempts, error: errMsg });
      updates.push(
        db
          .prepare(
            `UPDATE email_outbox
             SET status = 'dead_letter', attempts = ?, error = ?
             WHERE id = ?`,
          )
          .bind(nextAttempts, errMsg, row.id),
      );
    } else {
      retried += 1;
      const delayMs = OUTBOX_BACKOFF_MS[Math.min(row.attempts, OUTBOX_BACKOFF_MS.length - 1)];
      updates.push(
        db
          .prepare(
            `UPDATE email_outbox
             SET status = 'pending', attempts = ?, next_attempt_at = ?, error = ?
             WHERE id = ?`,
          )
          .bind(nextAttempts, nowMs + delayMs, errMsg, row.id),
      );
    }
  }

  if (updates.length > 0) {
    await db.batch(updates);
  }

  if (deadLetters.length > 0) {
    logWarn({
      event: 'email_outbox.dead_letter',
      count: deadLetters.length,
      provider: options.provider.name,
    });
    await sendSecondaryOwnerAlert({
      title: 'Email outbox dead-letter',
      message: `${deadLetters.length} wiadomości nie udało się wysłać (provider: ${options.provider.name}).`,
      details: {
        provider: options.provider.name,
        deadLetters: deadLetters.map(({ id, kind, attempts, error }) => ({
          id,
          kind,
          attempts,
          error,
        })),
      },
      environment: options.environment,
      sentryDsn: options.sentryDsn,
      webhookUrl: options.ownerAlertWebhookUrl,
      fetchImpl: options.alertFetchImpl,
      waitUntil: options.waitUntil,
    });
  }

  return {
    claimed: claimed.length,
    sent,
    retried,
    deadLettered,
  };
}
