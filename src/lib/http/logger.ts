const REDACTED_KEY_PATTERN =
  /^(email|email_normalized|to_email|phone|full_name|fullname|shipping_data|billing_data|token|access_token|confirm_token|unsubscribe_token|confirmToken|unsubscribeToken|csrf_token|csrfToken|cf-access-jwt-assertion|authorization|cookie|set-cookie|secret|password|dsn|sentry_dsn|resend_api_key|owner_alert_webhook_url|github_dispatch_token|ip)$/i;

/**
 * Recursively scrubs PII and secret keys before emitting structured logs or error payloads.
 */
export function scrubSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => scrubSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEY_PATTERN.test(key)) {
        output[key] = '[REDACTED]';
      } else {
        output[key] = scrubSensitiveData(entry, depth + 1);
      }
    }
    return output;
  }
  return value;
}

export interface LogFields {
  event: string;
  requestId?: string;
  route?: string;
  status?: number;
  ms?: number;
  [key: string]: unknown;
}

function emit(level: 'info' | 'warn' | 'error', fields: LogFields): void {
  const payload = JSON.stringify({
    level,
    at: new Date().toISOString(),
    ...(scrubSensitiveData(fields) as Record<string, unknown>),
  });

  if (level === 'error') {
    console.error(payload);
  } else if (level === 'warn') {
    console.warn(payload);
  } else {
    console.info(payload);
  }
}

export function logInfo(fields: LogFields): void {
  emit('info', fields);
}

export function logWarn(fields: LogFields): void {
  emit('warn', fields);
}

export function logError(fields: LogFields): void {
  emit('error', fields);
}
