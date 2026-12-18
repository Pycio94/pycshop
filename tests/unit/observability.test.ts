import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/lib/http/error-format';
import { withApiHandler } from '../../src/lib/http/handler';
import { scrubSensitiveData } from '../../src/lib/http/logger';
import {
  buildSentryEnvelope,
  captureServerException,
  parseSentryDsn,
} from '../../src/lib/http/sentry';
import { parseServerEnv } from '../../src/lib/security/env';

const EU_DSN = 'https://abc123public@o4500000000000000.ingest.de.sentry.io/4500000000000001';

describe('observability baseline (logger, error-format, Sentry EU envelope)', () => {
  it('parses EU and global Sentry DSNs and rejects malformed values', () => {
    expect(parseSentryDsn(EU_DSN)).toEqual({
      publicKey: 'abc123public',
      projectId: '4500000000000001',
      envelopeUrl: 'https://o4500000000000000.ingest.de.sentry.io/api/4500000000000001/envelope/',
    });
    expect(parseSentryDsn('http://insecure@example.com/1')).toBeNull();
    expect(parseSentryDsn('not-a-url')).toBeNull();
  });

  it('validates optional SENTRY_DSN in server env schema', () => {
    expect(parseServerEnv({ ENVIRONMENT: 'staging', SENTRY_DSN: '' }).SENTRY_DSN).toBeUndefined();
    expect(parseServerEnv({ ENVIRONMENT: 'staging', SENTRY_DSN: EU_DSN }).SENTRY_DSN).toBe(EU_DSN);
    expect(() => parseServerEnv({ ENVIRONMENT: 'staging', SENTRY_DSN: 'bad-dsn' })).toThrow();
  });

  it('recursively scrubs PII and secrets from logs and Sentry envelopes', () => {
    const scrubbed = scrubSensitiveData({
      event: 'order.test',
      email: 'jan@example.com',
      phone: '+48123456789',
      nested: {
        authorization: 'Bearer secret',
        shipping_data: { locker: 'WAW01A' },
        safe: 42,
      },
    });
    expect(scrubbed).toEqual({
      event: 'order.test',
      email: '[REDACTED]',
      phone: '[REDACTED]',
      nested: {
        authorization: '[REDACTED]',
        shipping_data: '[REDACTED]',
        safe: 42,
      },
    });

    const envelope = buildSentryEnvelope(EU_DSN, new Error('boom'), {
      environment: 'staging',
      requestId: 'req-1',
      route: '/api/test',
      extra: { email: 'buyer@example.com', okField: 'kept' },
    });
    expect(envelope).not.toContain('buyer@example.com');
    expect(envelope).toContain('kept');
    expect(envelope).toContain('boom');
  });

  it('sends Sentry envelope via fetchImpl and skips gracefully when DSN is absent', async () => {
    const skipped = await captureServerException(new Error('nope'), {
      context: { environment: 'local' },
    });
    expect(skipped).toEqual({ sent: false, reason: 'no_dsn' });

    const fetchMock = vi.fn(async () => new Response('', { status: 200 }));
    const result = await captureServerException(new Error('captured'), {
      dsn: EU_DSN,
      context: { environment: 'staging', route: '/api/health' },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.sent).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('ingest.de.sentry.io/api/4500000000000001/envelope/');
    expect((init.headers as Record<string, string>)['X-Sentry-Auth']).toContain('abc123public');
  });

  it('wraps API errors and unexpected 500s with requestId, no-store, and Sentry capture', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 200 }));
    const apiErrHandler = withApiHandler(
      '/api/v1/test',
      async () => {
        throw new ApiError('VALIDATION_FAILED', 'Bad input', 400);
      },
      {
        getEnv: () => ({ ENVIRONMENT: 'staging', SENTRY_DSN: EU_DSN }),
        fetchImpl: fetchMock as unknown as typeof fetch,
      },
    );

    const apiRes = await apiErrHandler(new Request('https://pycshop.test/api/v1/test'));
    expect(apiRes.status).toBe(400);
    expect(apiRes.headers.get('cache-control')).toBe('no-store');
    expect(apiRes.headers.get('x-request-id')).toBeTruthy();
    expect(await apiRes.json()).toEqual({
      error: { code: 'VALIDATION_FAILED', message: 'Bad input' },
    });
    expect(fetchMock).not.toHaveBeenCalled();

    const boomHandler = withApiHandler(
      '/api/v1/boom',
      async () => {
        throw new Error('unexpected crash');
      },
      {
        getEnv: () => ({ ENVIRONMENT: 'staging', SENTRY_DSN: EU_DSN }),
        fetchImpl: fetchMock as unknown as typeof fetch,
      },
    );
    const boomRes = await boomHandler(new Request('https://pycshop.test/api/v1/boom'));
    expect(boomRes.status).toBe(500);
    expect(boomRes.headers.get('x-request-id')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
