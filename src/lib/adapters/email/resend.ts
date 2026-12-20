import type { EmailMessage, EmailProvider, EmailSendResult } from './types';

const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
const RESEND_BATCH_URL = 'https://api.resend.com/emails/batch';
export const RESEND_MAX_BATCH_SIZE = 100;

interface ResendPayload {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  reply_to?: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
}

function toResendPayload(message: EmailMessage): ResendPayload {
  return {
    from: message.from,
    to: [message.to],
    subject: message.subject,
    html: message.html,
    text: message.text,
    ...(message.replyTo ? { reply_to: message.replyTo } : {}),
    ...(message.headers ? { headers: message.headers } : {}),
    ...(message.tags ? { tags: message.tags } : {}),
  };
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * Zero-dependency Resend HTTP API adapter using native `fetch` (SPEC.md §4.3, `[V8]`).
 * Supports `POST /emails`, `POST /emails/batch` (max 100 emails/call), and `Idempotency-Key`.
 */
export class ResendEmailProvider implements EmailProvider {
  readonly name = 'resend';
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { apiKey: string; fetchImpl?: typeof fetch }) {
    if (!options.apiKey || !options.apiKey.trim()) {
      throw new Error('ResendEmailProvider requires a non-empty apiKey.');
    }
    this.apiKey = options.apiKey.trim();
    this.fetchImpl = options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    try {
      const fetchFn = this.fetchImpl;
      const response = await fetchFn(RESEND_EMAILS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': message.idempotencyKey.slice(0, 256),
        },
        body: JSON.stringify(toResendPayload(message)),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        return {
          ok: false,
          provider: this.name,
          error: `HTTP ${response.status}: ${text.slice(0, 200)}`,
          retryable: isRetryableStatus(response.status),
        };
      }

      const data = (await response.json().catch(() => ({}))) as { id?: string };
      return {
        ok: true,
        provider: this.name,
        providerMessageId: data.id,
      };
    } catch (error) {
      return {
        ok: false,
        provider: this.name,
        error: error instanceof Error ? error.message : String(error),
        retryable: true,
      };
    }
  }

  async sendBatch(messages: EmailMessage[]): Promise<EmailSendResult[]> {
    if (messages.length === 0) return [];
    if (messages.length === 1) return [await this.send(messages[0])];

    const results: EmailSendResult[] = [];
    for (let offset = 0; offset < messages.length; offset += RESEND_MAX_BATCH_SIZE) {
      const chunk = messages.slice(offset, offset + RESEND_MAX_BATCH_SIZE);
      const batchKey = `batch:${chunk
        .map((m) => m.idempotencyKey)
        .join(',')
        .slice(0, 240)}`;

      try {
        const fetchFn = this.fetchImpl;
        const response = await fetchFn(RESEND_BATCH_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': batchKey,
          },
          body: JSON.stringify(chunk.map(toResendPayload)),
        });

        if (!response.ok) {
          const text = await response.text().catch(() => '');
          const retryable = isRetryableStatus(response.status);
          for (let i = 0; i < chunk.length; i++) {
            results.push({
              ok: false,
              provider: this.name,
              error: `HTTP ${response.status}: ${text.slice(0, 200)}`,
              retryable,
            });
          }
          continue;
        }

        const data = (await response.json().catch(() => ({}))) as {
          data?: Array<{ id?: string }>;
        };
        const ids = Array.isArray(data.data) ? data.data : [];
        for (let i = 0; i < chunk.length; i++) {
          results.push({
            ok: true,
            provider: this.name,
            providerMessageId: ids[i]?.id,
          });
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        for (let i = 0; i < chunk.length; i++) {
          results.push({
            ok: false,
            provider: this.name,
            error: msg,
            retryable: true,
          });
        }
      }
    }

    return results;
  }
}
