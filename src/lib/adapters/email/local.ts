import { logInfo } from '../../http/logger';
import type { EmailMessage, EmailProvider, EmailSendResult } from './types';

export interface CapturedLocalEmail {
  capturedAt: string;
  providerMessageId: string;
  message: EmailMessage;
}

const MAX_CAPTURED_EMAILS = 50;
const capturedEmails: CapturedLocalEmail[] = [];

function extractDomain(email: string): string {
  const idx = email.lastIndexOf('@');
  return idx >= 0 ? email.slice(idx + 1).toLowerCase() : 'unknown';
}

export function getCapturedLocalEmails(): readonly CapturedLocalEmail[] {
  return capturedEmails;
}

export function clearCapturedLocalEmails(): void {
  capturedEmails.length = 0;
}

/**
 * 100% `workerd`-safe local/staging email transport (zero `node:fs` imports).
 * Captures rendered emails in an isolate ring buffer and emits PII-scrubbed logs.
 */
export class LocalEmailProvider implements EmailProvider {
  readonly name = 'local';
  private readonly onCapture?: (entry: CapturedLocalEmail) => void | Promise<void>;

  constructor(options: { onCapture?: (entry: CapturedLocalEmail) => void | Promise<void> } = {}) {
    this.onCapture = options.onCapture;
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const providerMessageId = `local_${crypto.randomUUID()}`;
    const entry: CapturedLocalEmail = {
      capturedAt: new Date().toISOString(),
      providerMessageId,
      message,
    };

    capturedEmails.push(entry);
    if (capturedEmails.length > MAX_CAPTURED_EMAILS) {
      capturedEmails.shift();
    }

    if (this.onCapture) {
      await this.onCapture(entry);
    }

    logInfo({
      event: 'email.local_captured',
      providerMessageId,
      recipientDomain: extractDomain(message.to),
      subject: message.subject,
      idempotencyKey: message.idempotencyKey,
    });

    return {
      ok: true,
      provider: this.name,
      providerMessageId,
    };
  }

  async sendBatch(messages: EmailMessage[]): Promise<EmailSendResult[]> {
    const results: EmailSendResult[] = [];
    for (const message of messages) {
      results.push(await this.send(message));
    }
    return results;
  }
}
