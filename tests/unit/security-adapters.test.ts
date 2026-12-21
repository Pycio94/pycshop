import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkMemoryRateLimit,
  enforceReservationRateLimits,
  resetMemoryRateLimits,
} from '../../src/lib/adapters/rate-limit';
import {
  TEST_TURNSTILE_FAIL_SECRET,
  TEST_TURNSTILE_PASS_SECRET,
  verifyTurnstileToken,
} from '../../src/lib/adapters/turnstile';
import {
  assertSameOrigin,
  getClientIp,
  getOrCreateSession,
  getSessionFromRequest,
  readJsonBodyLimited,
} from '../../src/lib/http/session';
import { parseServerEnv, resolveReservationSecrets } from '../../src/lib/security/env';
import {
  generateRandomToken,
  hashIpDaily,
  hmacSha256Hex,
  sha256Hex,
} from '../../src/lib/security/hmac';

beforeEach(() => {
  resetMemoryRateLimits();
});

describe('HMAC, session, Turnstile, and rate-limit adapters', () => {
  it('computes deterministic SHA-256, HMAC-SHA-256, daily IP hash, and random tokens', async () => {
    const h1 = await sha256Hex('hello');
    expect(h1).toHaveLength(64);
    expect(await sha256Hex('hello')).toBe(h1);

    const mac = await hmacSha256Hex('secret', 'msg');
    expect(mac).toHaveLength(64);
    expect(await hmacSha256Hex('other-secret', 'msg')).not.toBe(mac);

    const day1 = await hashIpDaily('ip-secret', '203.0.113.10', Date.parse('2026-12-20T10:00:00Z'));
    const day2 = await hashIpDaily('ip-secret', '203.0.113.10', Date.parse('2026-12-21T10:00:00Z'));
    expect(day1).not.toBe(day2);

    const t1 = generateRandomToken(16);
    const t2 = generateRandomToken(16);
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(20);
  });

  it('fails closed for missing production secrets and provides dev/test defaults otherwise', () => {
    expect(() => resolveReservationSecrets(parseServerEnv({ ENVIRONMENT: 'production' }))).toThrow(
      /production secrets/i,
    );

    const staging = resolveReservationSecrets(parseServerEnv({ ENVIRONMENT: 'staging' }));
    expect(staging.turnstileSecretKey).toBe(TEST_TURNSTILE_PASS_SECRET);
  });

  it('creates and reads __Host-sid cookie, extracts IP, enforces same-origin & 8 KB body cap', async () => {
    const req = new Request('https://pycshop.example/api/v1/reservations', {
      method: 'POST',
      headers: {
        'CF-Connecting-IP': '198.51.100.7',
        Origin: 'https://pycshop.example',
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ok: true }),
    });

    assertSameOrigin(req);
    expect(getClientIp(req)).toBe('198.51.100.7');
    expect(await readJsonBodyLimited(req, 8192)).toEqual({ ok: true });

    const created = await getOrCreateSession(req, 'secret', 'staging');
    expect(created.setCookieHeader).toContain('__Host-sid=');
    expect(created.setCookieHeader).toContain('HttpOnly');
    expect(created.setCookieHeader).toContain('Secure');
    expect(created.setCookieHeader).toContain('SameSite=Lax');

    const withCookie = new Request('https://pycshop.example/api/v1/reservations/current', {
      headers: { Cookie: `__Host-sid=${created.sessionId}` },
    });
    const parsed = await getSessionFromRequest(withCookie, 'secret', 'staging');
    expect(parsed?.sessionHash).toBe(created.sessionHash);

    // Cross-site blocked
    const cross = new Request('https://pycshop.example/api/v1/reservations', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(() => assertSameOrigin(cross)).toThrow(/międzydomenowe|Origin/i);

    // `Origin: null` allowed ONLY when browser Fetch Metadata confirms `same-origin`
    const nullSameOrigin = new Request('https://pycshop.example/api/admin/test-alert', {
      method: 'POST',
      headers: { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(() => assertSameOrigin(nullSameOrigin)).not.toThrow();

    const nullCrossSite = new Request('https://pycshop.example/api/admin/test-alert', {
      method: 'POST',
      headers: { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(() => assertSameOrigin(nullCrossSite)).toThrow(/międzydomenowe|Origin/i);

    const nullNoFetchSite = new Request('https://pycshop.example/api/admin/test-alert', {
      method: 'POST',
      headers: { Origin: 'null' },
    });
    expect(() => assertSameOrigin(nullNoFetchSite)).toThrow(/Nieprawidłowy nagłówek Origin/i);

    // Oversized body blocked (> 8 KB)
    const big = new Request('https://pycshop.example/api/v1/reservations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'a'.repeat(9000) }),
    });
    await expect(readJsonBodyLimited(big, 8192)).rejects.toThrow(/8 KB/);

    // Wrong Content-Type blocked
    const wrongType = new Request('https://pycshop.example/api/v1/reservations', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'hi',
    });
    await expect(readJsonBodyLimited(wrongType, 8192)).rejects.toThrow(/application\/json/);
  });

  it('verifies Turnstile test keys and real siteverify responses', async () => {
    expect(
      (
        await verifyTurnstileToken({
          secretKey: TEST_TURNSTILE_PASS_SECRET,
          token: 'dummy-token',
          environment: 'staging',
        })
      ).ok,
    ).toBe(true);

    expect(
      (
        await verifyTurnstileToken({
          secretKey: TEST_TURNSTILE_FAIL_SECRET,
          token: 'dummy-token',
          environment: 'staging',
        })
      ).ok,
    ).toBe(false);

    expect(
      (await verifyTurnstileToken({ secretKey: TEST_TURNSTILE_PASS_SECRET, token: '' })).ok,
    ).toBe(false);

    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true, 'error-codes': [] }), { status: 200 }),
    );
    const verified = await verifyTurnstileToken({
      secretKey: 'real-secret',
      token: 'valid-token',
      remoteIp: '203.0.113.1',
      environment: 'production',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(verified.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('enforces 6/min per IP and 4/min per session rate limits', async () => {
    expect(checkMemoryRateLimit('k', 2, 60_000, 1000).success).toBe(true);
    expect(checkMemoryRateLimit('k', 2, 60_000, 1001).success).toBe(true);
    expect(checkMemoryRateLimit('k', 2, 60_000, 1002).success).toBe(false);
    expect(checkMemoryRateLimit('k', 2, 60_000, 62_000).success).toBe(true);

    // Session cap: 4/min on same session (with fresh IP so IP cap of 6/min isn't hit first)
    for (let i = 0; i < 4; i++) {
      await enforceReservationRateLimits({
        ipHash: 'ip-session-test',
        sessionHash: 'sid-1',
        nowMs: 1000,
      });
    }
    await expect(
      enforceReservationRateLimits({
        ipHash: 'ip-session-test',
        sessionHash: 'sid-1',
        nowMs: 1000,
      }),
    ).rejects.toThrow(/sesji/i);

    // IP cap: 6/min across distinct sessions
    for (let i = 1; i <= 6; i++) {
      await enforceReservationRateLimits({
        ipHash: 'ip-cap-test',
        sessionHash: `sid-ip-${i}`,
        nowMs: 1000,
      });
    }
    await expect(
      enforceReservationRateLimits({
        ipHash: 'ip-cap-test',
        sessionHash: 'sid-ip-7',
        nowMs: 1000,
      }),
    ).rejects.toThrow(/Za dużo prób/);
  });
});
