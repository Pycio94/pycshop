import { describe, expect, it, vi } from 'vitest';
import {
  clearCapturedLocalEmails,
  getCapturedLocalEmails,
  LocalEmailProvider,
} from '../../src/lib/adapters/email/local';
import { RESEND_MAX_BATCH_SIZE, ResendEmailProvider } from '../../src/lib/adapters/email/resend';
import { enforceWaitlistRateLimit, resetMemoryRateLimits } from '../../src/lib/adapters/rate-limit';
import { createUnsubscribeToken, verifyUnsubscribeToken } from '../../src/lib/domain/waitlist';
import { renderOutboxEmail } from '../../src/lib/email/templates/index';
import { escapeHtml } from '../../src/lib/email/templates/layout';
import { scrubSensitiveData } from '../../src/lib/http/logger';

describe('Polish email templates (HTML + text, XSS escaping, RFC 8058 headers)', () => {
  it('renders all 6 outbox kinds safely and escapes untrusted HTML', () => {
    const confirm = renderOutboxEmail(
      'waitlist_confirm',
      JSON.stringify({
        confirmUrl: 'https://pycshop.pl/lista/potwierdz?token=ABC123',
        expiresHours: 48,
      }),
    );
    expect(confirm.subject).toContain('Potwierdź');
    expect(confirm.html).toContain('Potwierdzam zapis');
    expect(confirm.text).toContain('https://pycshop.pl/lista/potwierdz?token=ABC123');
    expect(confirm.headers).toBeUndefined();

    const dropAlert = renderOutboxEmail(
      'drop_alert',
      JSON.stringify({
        dropTitle: 'Drop <script>alert(1)</script>',
        dropUrl: 'https://pycshop.pl/',
        unsubscribeUrl: 'https://pycshop.pl/lista/wypisz?token=TOK',
        unsubscribeApiUrl: 'https://pycshop.pl/api/v1/waitlist/unsubscribe?token=TOK',
      }),
    );
    expect(dropAlert.html).not.toContain('<script>');
    expect(dropAlert.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(dropAlert.headers).toEqual({
      'List-Unsubscribe': '<https://pycshop.pl/api/v1/waitlist/unsubscribe?token=TOK>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });

    const orderConfirm = renderOutboxEmail(
      'order_confirmation',
      JSON.stringify({
        publicNumber: 'PYC-2026-0001',
        totalMinor: 6599,
        statusUrl: 'https://pycshop.pl/zamowienie/TOK',
      }),
    );
    expect(orderConfirm.html).toContain('65,99');
    expect(orderConfirm.headers).toBeUndefined();

    const shipped = renderOutboxEmail(
      'order_shipped',
      JSON.stringify({
        publicNumber: 'PYC-2026-0001',
        trackingNumber: '6200001234567890',
        statusUrl: 'https://pycshop.pl/zamowienie/TOK',
      }),
    );
    expect(shipped.html).toContain('6200001234567890');
    expect(shipped.headers).toBeUndefined();

    const cancelled = renderOutboxEmail(
      'order_cancelled',
      JSON.stringify({
        publicNumber: 'PYC-2026-0001',
        reason: 'Prośba kupującego',
        statusUrl: 'https://pycshop.pl/zamowienie/TOK',
      }),
    );
    expect(cancelled.html).toContain('Prośba kupującego');
    expect(cancelled.headers).toBeUndefined();

    const ownerAlert = renderOutboxEmail(
      'owner_alert',
      JSON.stringify({
        title: 'Dead letter',
        message: 'Check outbox',
        details: { id: '01X' },
      }),
    );
    expect(ownerAlert.subject).toContain('[pycshop alert]');
    expect(ownerAlert.html).toContain('01X');

    expect(escapeHtml(`a&b<c>"d"'e'`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&#39;e&#39;');
    expect(() => renderOutboxEmail('unknown_kind', '{}')).toThrow(/Unknown email_outbox kind/);
  });
});

describe('ResendEmailProvider', () => {
  it('sends single email with Idempotency-Key and classifies retryable vs permanent errors', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 're_1' }), { status: 200 }))
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(new Response('bad domain', { status: 422 }));

    const provider = new ResendEmailProvider({ apiKey: 're_test_key', fetchImpl: fetchMock });
    const msg = {
      to: 'jan@example.pl',
      from: 'pycshop <noreply@pycshop.pl>',
      subject: 'Test',
      html: '<p>Hi</p>',
      text: 'Hi',
      idempotencyKey: 'dedupe-1',
    };

    const ok = await provider.send(msg);
    expect(ok).toEqual({ ok: true, provider: 'resend', providerMessageId: 're_1' });
    const [, init] = fetchMock.mock.calls[0];
    expect((init?.headers as Record<string, string>)['Idempotency-Key']).toBe('dedupe-1');

    const retryable = await provider.send(msg);
    expect(retryable.ok).toBe(false);
    expect(retryable.retryable).toBe(true);

    const permanent = await provider.send(msg);
    expect(permanent.ok).toBe(false);
    expect(permanent.retryable).toBe(false);
  });

  it('chunks sendBatch at 100 emails per request against /emails/batch', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body)) as unknown[];
      return new Response(JSON.stringify({ data: parsed.map((_, idx) => ({ id: `id_${idx}` })) }), {
        status: 200,
      });
    });

    const provider = new ResendEmailProvider({ apiKey: 're_test_key', fetchImpl: fetchMock });
    const messages = Array.from({ length: RESEND_MAX_BATCH_SIZE + 5 }, (_, i) => ({
      to: `u${i}@example.pl`,
      from: 'pycshop <noreply@pycshop.pl>',
      subject: 'Alert',
      html: '<p>Drop</p>',
      text: 'Drop',
      idempotencyKey: `k-${i}`,
    }));

    const results = await provider.sendBatch(messages);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.resend.com/emails/batch');
    expect(results).toHaveLength(RESEND_MAX_BATCH_SIZE + 5);
    expect(results.every((r) => r.ok)).toBe(true);
  });
});

describe('LocalEmailProvider & token/PII scrubbing', () => {
  it('captures emails in memory ring buffer and scrubs tokens from logs', async () => {
    clearCapturedLocalEmails();
    const provider = new LocalEmailProvider();
    const res = await provider.send({
      to: 'buyer@example.pl',
      from: 'pycshop <noreply@pycshop.local>',
      subject: 'Hello',
      html: '<p>Test</p>',
      text: 'Test',
      idempotencyKey: 'local-1',
    });

    expect(res.ok).toBe(true);
    expect(getCapturedLocalEmails()).toHaveLength(1);

    const scrubbed = scrubSensitiveData({
      confirmToken: 'secret-1',
      unsubscribeToken: 'secret-2',
      resend_api_key: 're_secret',
      safe: 'ok',
    }) as Record<string, unknown>;
    expect(scrubbed).toEqual({
      confirmToken: '[REDACTED]',
      unsubscribeToken: '[REDACTED]',
      resend_api_key: '[REDACTED]',
      safe: 'ok',
    });
  });

  it('signs and verifies stateless HMAC unsubscribe tokens and rejects tampering', async () => {
    const token = await createUnsubscribeToken('test-secret', '01SUBSCRIBER');
    expect(await verifyUnsubscribeToken('test-secret', token)).toBe('01SUBSCRIBER');
    expect(await verifyUnsubscribeToken('other-secret', token)).toBeNull();
    expect(await verifyUnsubscribeToken('test-secret', `${token.slice(0, -1)}0`)).toBeNull();
    expect(await verifyUnsubscribeToken('test-secret', 'malformed')).toBeNull();
  });

  it('enforces waitlist 5/hour rate limit per ip_hash', async () => {
    resetMemoryRateLimits();
    const now = Date.parse('2026-12-20T18:00:00Z');
    for (let i = 0; i < 5; i++) {
      await expect(enforceWaitlistRateLimit({ ipHash: 'ip-wl-1', nowMs: now })).resolves.toBe(
        undefined,
      );
    }
    await expect(enforceWaitlistRateLimit({ ipHash: 'ip-wl-1', nowMs: now })).rejects.toMatchObject(
      {
        code: 'RATE_LIMITED',
        status: 429,
      },
    );
  });
});
