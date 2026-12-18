import { scrubSensitiveData } from './logger';

export interface ParsedSentryDsn {
  publicKey: string;
  projectId: string;
  envelopeUrl: string;
}

export interface SentryCaptureContext {
  environment: string;
  requestId?: string;
  route?: string;
  extra?: Record<string, unknown>;
}

/**
 * Parses global (`*.ingest.sentry.io`) and EU (`*.ingest.de.sentry.io`) Sentry DSNs.
 */
export function parseSentryDsn(dsn: string): ParsedSentryDsn | null {
  try {
    const url = new URL(dsn.trim());
    if (url.protocol !== 'https:' || !url.username) {
      return null;
    }
    const projectId = url.pathname.replace(/^\/+|\/+$/g, '');
    if (!/^\d+$/.test(projectId)) {
      return null;
    }
    return {
      publicKey: url.username,
      projectId,
      envelopeUrl: `${url.protocol}//${url.host}/api/${projectId}/envelope/`,
    };
  } catch {
    return null;
  }
}

function toEventId(): string {
  return crypto.randomUUID().replaceAll('-', '');
}

/**
 * Builds a minimal zero-dependency Sentry v7 Envelope string with PII scrubbing.
 */
export function buildSentryEnvelope(
  dsn: string,
  error: unknown,
  context: SentryCaptureContext,
): string {
  const eventId = toEventId();
  const normalizedError =
    error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'Unknown error');

  const envelopeHeader = {
    event_id: eventId,
    sent_at: new Date().toISOString(),
    dsn,
  };

  const itemHeader = {
    type: 'event',
  };

  const eventPayload = {
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    level: 'error',
    platform: 'javascript',
    environment: context.environment,
    exception: {
      values: [
        {
          type: normalizedError.name || 'Error',
          value: normalizedError.message,
        },
      ],
    },
    tags: {
      ...(context.route ? { route: context.route } : {}),
      ...(context.requestId ? { request_id: context.requestId } : {}),
    },
    extra: scrubSensitiveData(context.extra ?? {}),
  };

  return [
    JSON.stringify(envelopeHeader),
    JSON.stringify(itemHeader),
    JSON.stringify(eventPayload),
  ].join('\n');
}

/**
 * Sends a scrubbed exception event to Sentry via native `fetch` without blocking the response.
 */
export async function captureServerException(
  error: unknown,
  options: {
    dsn?: string;
    context: SentryCaptureContext;
    fetchImpl?: typeof fetch;
    waitUntil?: (promise: Promise<unknown>) => void;
  },
): Promise<{ sent: boolean; reason?: string }> {
  if (!options.dsn) {
    return { sent: false, reason: 'no_dsn' };
  }

  const parsed = parseSentryDsn(options.dsn);
  if (!parsed) {
    return { sent: false, reason: 'invalid_dsn' };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const envelope = buildSentryEnvelope(options.dsn, error, options.context);

  const sendPromise = fetchFn(parsed.envelopeUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}`,
    },
    body: envelope,
  })
    .then((res) => ({ sent: res.ok, reason: res.ok ? undefined : `http_${res.status}` }))
    .catch(() => ({ sent: false, reason: 'network_error' }));

  if (options.waitUntil) {
    options.waitUntil(sendPromise);
    return { sent: true };
  }

  return sendPromise;
}
