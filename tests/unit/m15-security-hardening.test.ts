import { beforeEach, describe, expect, it } from 'vitest';
import { enforceHealthRateLimit, resetMemoryRateLimits } from '../../src/lib/adapters/rate-limit';
import { scrubSensitiveData } from '../../src/lib/http/logger';
import { createAdminCsrfToken, verifyAdminCsrfToken } from '../../src/lib/security/admin-csrf';
import {
  API_CSP_HEADER,
  buildCspDirectives,
  buildSecurityHeaders,
  extractInlineCspHashes,
  formatCspHeader,
  HSTS_RAMP_HEADER,
  PERMISSIONS_POLICY_HEADER,
} from '../../src/lib/security/csp';
import { parseServerEnv, resolveReservationSecrets } from '../../src/lib/security/env';
import { hashIpDaily, hmacSha256Hex, sha256Hex } from '../../src/lib/security/hmac';

beforeEach(() => {
  resetMemoryRateLimits();
});

describe('M15 security headers, CSP hashing, and route snapshots', () => {
  it('extracts deterministic SHA-256 hashes only for executable inline script/style tags', async () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <script type="application/ld+json">{"@type":"WebSite"}</script>
          <script type="application/json" data-gallery-data="x">{"items":[]}</script>
          <script type="module" src="/_astro/app.js"></script>
          <script>window.__ok = 1;</script>
          <script>window.__ok = 1;</script>
          <style>.a { color: red; }</style>
        </head>
        <body></body>
      </html>
    `;
    const first = await extractInlineCspHashes(html);
    const second = await extractInlineCspHashes(html);

    expect(first).toEqual(second);
    expect(first.scriptHashes).toHaveLength(1);
    expect(first.scriptHashes[0]).toMatch(/^'sha256-[A-Za-z0-9+/=]+'$/);
    expect(first.styleHashes).toHaveLength(1);
    expect(first.styleHashes[0]).toMatch(/^'sha256-[A-Za-z0-9+/=]+'$/);
  });

  it('produces strict enforced headers across all 6 route classes with zero script unsafe-inline', () => {
    const sampleHash = "'sha256-Kq1feuS3hdUBFf1eYWFkOsBG5HJaGgD0BM9SL965tGw='";
    const sampleStyleHash = "'sha256-vv9IoKo7BSLbWcUHr3tNmfNVmm5L/9Cfn2H6LMk7/ow='";

    const standardCsp = formatCspHeader(
      buildCspDirectives({
        scriptHashes: [sampleHash],
        styleHashes: [sampleStyleHash],
        upgradeInsecureRequests: true,
      }),
    );
    const checkoutCsp = formatCspHeader(
      buildCspDirectives({
        scriptHashes: [sampleHash],
        styleHashes: [sampleStyleHash],
        includeInPostGeowidget: true,
        upgradeInsecureRequests: true,
      }),
    );

    const routeExpectations = [
      {
        pathname: '/',
        contentType: 'text/html; charset=utf-8',
        csp: standardCsp,
        referrer: 'strict-origin-when-cross-origin',
        coop: 'same-origin',
        noindex: false,
      },
      {
        pathname: '/kasa',
        contentType: 'text/html; charset=utf-8',
        csp: checkoutCsp,
        referrer: 'strict-origin-when-cross-origin',
        coop: 'same-origin-allow-popups',
        noindex: true,
      },
      {
        pathname: '/zamowienie/tok123',
        contentType: 'text/html; charset=utf-8',
        csp: standardCsp,
        referrer: 'no-referrer',
        coop: 'same-origin',
        noindex: true,
      },
      {
        pathname: '/lista/potwierdz',
        contentType: 'text/html; charset=utf-8',
        csp: standardCsp,
        referrer: 'no-referrer',
        coop: 'same-origin',
        noindex: true,
      },
      {
        pathname: '/admin',
        contentType: 'text/html; charset=utf-8',
        csp: standardCsp,
        referrer: 'no-referrer',
        coop: 'same-origin',
        noindex: true,
      },
      {
        pathname: '/api/v1/reservations',
        contentType: 'application/json',
        csp: API_CSP_HEADER,
        referrer: 'strict-origin-when-cross-origin',
        coop: 'same-origin',
        noindex: true,
      },
    ];

    for (const row of routeExpectations) {
      const headers = buildSecurityHeaders({
        pathname: row.pathname,
        contentType: row.contentType,
        isHttps: true,
        cspHeader: row.csp,
      });
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
      expect(headers['X-Frame-Options']).toBe('DENY');
      expect(headers['Permissions-Policy']).toBe(PERMISSIONS_POLICY_HEADER);
      expect(headers['Referrer-Policy']).toBe(row.referrer);
      expect(headers['Cross-Origin-Opener-Policy']).toBe(row.coop);
      expect(headers['Strict-Transport-Security']).toBe(HSTS_RAMP_HEADER);
      expect(Boolean(headers['X-Robots-Tag'])).toBe(row.noindex);

      const csp = headers['Content-Security-Policy'];
      expect(csp).toContain("frame-ancestors 'none'");
      if (row.contentType.includes('text/html')) {
        const scriptSrc = csp
          .split(';')
          .map((d) => d.trim())
          .find((d) => d.startsWith('script-src '));
        expect(scriptSrc).toBeDefined();
        expect(scriptSrc).not.toContain("'unsafe-inline'");
        expect(scriptSrc).not.toContain("'unsafe-eval'");
        expect(csp).toContain("object-src 'none'");
        expect(csp).toContain("base-uri 'self'");
        expect(csp).toContain('upgrade-insecure-requests');
      } else {
        expect(csp).toBe(API_CSP_HEADER);
      }
    }

    // Geowidget hosts scoped strictly to /kasa
    expect(standardCsp).not.toContain('geowidget.inpost.pl');
    expect(standardCsp).toContain(`style-src-elem 'self' ${sampleStyleHash}`);
    expect(checkoutCsp).toContain('https://geowidget.inpost.pl');

    // HSTS omitted on plain HTTP
    const httpHeaders = buildSecurityHeaders({
      pathname: '/',
      contentType: 'text/html',
      isHttps: false,
      cspHeader: standardCsp,
    });
    expect(httpHeaders['Strict-Transport-Security']).toBeUndefined();
  });
});

describe('M15 secret separation, rotation, and threat-model checks', () => {
  const sessionSecretA = 'session-secret-alpha-0123456789abcdef';
  const sessionSecretB = 'session-secret-beta--0123456789abcdef';
  const ipSecretA = 'ip-hash-secret-alpha-0123456789abcdef';
  const ipSecretB = 'ip-hash-secret-beta--0123456789abcdef';

  it('rejects reused or short HMAC secrets in production and rejects PUBLIC_ secret exposure', () => {
    expect(() =>
      resolveReservationSecrets(
        parseServerEnv({
          ENVIRONMENT: 'production',
          SESSION_HMAC_SECRET: sessionSecretA,
          IP_HMAC_SECRET: sessionSecretA,
          TURNSTILE_SECRET_KEY: 'real-turnstile-secret',
        }),
      ),
    ).toThrow(/distinct/i);

    expect(() =>
      resolveReservationSecrets(
        parseServerEnv({
          ENVIRONMENT: 'production',
          SESSION_HMAC_SECRET: 'too-short',
          IP_HMAC_SECRET: ipSecretA,
          TURNSTILE_SECRET_KEY: 'real-turnstile-secret',
        }),
      ),
    ).toThrow(/32 characters/i);

    expect(() => parseServerEnv({ PUBLIC_API_KEY: 'oops' })).toThrow(/PUBLIC_/);
    expect(() => parseServerEnv({ PUBLIC_STRIPE_SECRET: 'oops' })).toThrow(/PUBLIC_/);
    expect(() => parseServerEnv({ PUBLIC_AUTH_TOKEN: 'oops' })).toThrow(/PUBLIC_/);
    expect(() => parseServerEnv({ PUBLIC_DB_PASSWORD: 'oops' })).toThrow(/PUBLIC_/);
  });

  it('isolates secret rotation across session hashes, IP hashes, CSRF tokens, and order tokens', async () => {
    const nowMs = Date.parse('2026-12-21T12:00:00Z');
    const sidHashA = await hmacSha256Hex(sessionSecretA, 'sid:sample-session');
    const sidHashB = await hmacSha256Hex(sessionSecretB, 'sid:sample-session');
    expect(sidHashA).not.toBe(sidHashB);

    const csrfToken = await createAdminCsrfToken(sessionSecretA, 'owner@pycshop.pl', nowMs);
    expect(await verifyAdminCsrfToken(sessionSecretA, 'owner@pycshop.pl', csrfToken, nowMs)).toBe(
      true,
    );
    expect(await verifyAdminCsrfToken(sessionSecretB, 'owner@pycshop.pl', csrfToken, nowMs)).toBe(
      false,
    );

    // Order status links use unkeyed SHA-256, so rotating HMAC keys never breaks buyer links.
    const orderTokenHash1 = await sha256Hex('buyer-128bit-token');
    const orderTokenHash2 = await sha256Hex('buyer-128bit-token');
    expect(orderTokenHash1).toBe(orderTokenHash2);

    // Rotating IP HMAC secret changes IP hashes without affecting sessions or order tokens.
    const ipHashA = await hashIpDaily(ipSecretA, '203.0.113.9', nowMs);
    const ipHashB = await hashIpDaily(ipSecretB, '203.0.113.9', nowMs);
    expect(ipHashA).not.toBe(ipHashB);
  });

  it('rate-limits /api/health at 60/min per IP hash and scrubs PII from logs', async () => {
    for (let i = 0; i < 60; i++) {
      await enforceHealthRateLimit({ ipHash: 'health-ip-1', nowMs: 1000 });
    }
    await expect(
      enforceHealthRateLimit({ ipHash: 'health-ip-1', nowMs: 1000 }),
    ).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      status: 429,
    });

    const scrubbed = scrubSensitiveData({
      email: 'buyer@example.pl',
      phone: '+48501234567',
      fullName: 'Jan Kowalski',
      token: 'super-secret-token',
      cookie: '__Host-sid=abc',
      secret: 'whsec_test_123',
      ip: '203.0.113.9',
      orderId: 'PYC-2026-0001',
    }) as Record<string, unknown>;
    expect(scrubbed).toEqual({
      email: '[REDACTED]',
      phone: '[REDACTED]',
      fullName: '[REDACTED]',
      token: '[REDACTED]',
      cookie: '[REDACTED]',
      secret: '[REDACTED]',
      ip: '[REDACTED]',
      orderId: 'PYC-2026-0001',
    });
  });
});
