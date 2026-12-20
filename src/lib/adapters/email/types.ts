export interface EmailMessage {
  to: string;
  from: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  idempotencyKey: string;
  tags?: Array<{ name: string; value: string }>;
}

export interface EmailSendResult {
  ok: boolean;
  provider: string;
  providerMessageId?: string;
  error?: string;
  retryable?: boolean;
}

/**
 * Thin transactional/marketing email adapter (SPEC.md §4.3).
 */
export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<EmailSendResult>;
  sendBatch(messages: EmailMessage[]): Promise<EmailSendResult[]>;
}
