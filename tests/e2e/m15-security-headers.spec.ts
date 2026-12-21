import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

function getScriptSrcDirective(csp: string): string {
  return (
    csp
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('script-src ')) ?? ''
  );
}

test('built static _headers enforces hashed CSP without script unsafe-inline and sets HSTS', () => {
  const headersPath = path.resolve('.cloudflare/output/v1/workers/default/assets/_headers');
  expect(fs.existsSync(headersPath)).toBe(true);
  const content = fs.readFileSync(headersPath, 'utf8');

  expect(content).toContain('Strict-Transport-Security: max-age=300');
  const cspLine = content
    .split(/\r?\n/)
    .find((line) => line.trim().startsWith('Content-Security-Policy:'));
  expect(cspLine).toBeDefined();

  const cspValue = (cspLine ?? '').split(':').slice(1).join(':').trim();
  const scriptSrc = getScriptSrcDirective(cspValue);
  expect(scriptSrc).toContain("'sha256-");
  expect(scriptSrc).not.toContain("'unsafe-inline'");
  expect(scriptSrc).not.toContain("'unsafe-eval'");
  expect(cspValue).toContain("frame-ancestors 'none'");
  expect(cspValue).toContain("object-src 'none'");
});

test('SSR routes return enforced CSP + hardened security headers and zero browser CSP violations', async ({
  page,
  request,
}) => {
  const violations: Array<{ pageUrl: string; directive: string; blockedURI: string }> = [];
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      (window as Window & { __cspViolations?: unknown[] }).__cspViolations ??= [];
      (window as Window & { __cspViolations?: unknown[] }).__cspViolations!.push({
        directive: event.violatedDirective,
        blockedURI: event.blockedURI,
      });
    });
  });

  // Mock active hold so /kasa renders CheckoutForm + InPost modal
  const now = Date.now();
  await page.route('**/api/v1/reservations/current', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: now,
        reservation: {
          id: 'res-m15-sec',
          status: 'active',
          createdAt: now,
          expiresAt: now + 600_000,
          remainingMs: 600_000,
          items: [
            {
              variantId: 'prod-mikolaj-crash:std-mag',
              qty: 1,
              unitPriceMinor: 4900,
              lineTotalMinor: 4900,
            },
          ],
          subtotalMinor: 4900,
          maxParcelSize: 'A',
          shippingOptions: [
            { method: 'inpost_locker', parcelSize: 'A', priceMinor: 1699, currency: 'PLN' },
            { method: 'courier', parcelSize: 'A', priceMinor: 1999, currency: 'PLN' },
          ],
          currency: 'PLN',
        },
      }),
    });
  });

  // Check API headers directly
  const healthRes = await request.get('/api/health');
  expect(healthRes.headers()['x-content-type-options']).toBe('nosniff');
  expect(healthRes.headers()['x-frame-options']).toBe('DENY');
  expect(healthRes.headers()['content-security-policy']).toContain("default-src 'none'");
  expect(healthRes.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(healthRes.headers()['x-robots-tag']).toBe('noindex, nofollow');
  expect(healthRes.headers()['cache-control']).toBe('no-store');

  // Check SSR privacy headers
  for (const route of ['/zamowienie/invalid-token-12345678', '/lista/potwierdz']) {
    const res = await page.goto(route);
    const headers = res?.headers() ?? {};
    const csp = headers['content-security-policy'] ?? '';
    expect(getScriptSrcDirective(csp), `script-src on ${route}`).not.toContain("'unsafe-inline'");
    expect(csp, `frame-ancestors on ${route}`).toContain("frame-ancestors 'none'");
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['permissions-policy']).toContain('camera=()');
    expect(headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(headers['cache-control']).toBe('no-store');
    const found = await page.evaluate(
      () =>
        (window as Window & { __cspViolations?: Array<{ directive: string; blockedURI: string }> })
          .__cspViolations ?? [],
    );
    for (const v of found) violations.push({ pageUrl: route, ...v });
  }

  // Check /kasa COOP + CSP + InPost dialog interaction
  const kasaRes = await page.goto('/kasa');
  const kasaHeaders = kasaRes?.headers() ?? {};
  expect(kasaHeaders['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
  expect(getScriptSrcDirective(kasaHeaders['content-security-policy'] ?? '')).not.toContain(
    "'unsafe-inline'",
  );
  await page.locator('[data-inpost-open-btn]').click();
  await expect(page.locator('[data-inpost-dialog]')).toBeVisible();
  await page.keyboard.press('Escape');
  const kasaViolations = await page.evaluate(
    () =>
      (window as Window & { __cspViolations?: Array<{ directive: string; blockedURI: string }> })
        .__cspViolations ?? [],
  );
  for (const v of kasaViolations) violations.push({ pageUrl: '/kasa', ...v });

  // Check static pages + CartDrawer interaction
  for (const route of ['/', '/produkty/mikolaj-crash', '/regulamin']) {
    await page.goto(route);
    if (route === '/') {
      const btnIsland = page.locator('[data-cart-button]').locator('xpath=ancestor::astro-island');
      const drawerIsland = page
        .locator('[data-cart-drawer]')
        .locator('xpath=ancestor::astro-island');
      await expect(btnIsland).not.toHaveAttribute('ssr', '');
      await expect(drawerIsland).not.toHaveAttribute('ssr', '');
      await page.locator('[data-cart-button]').click();
      await expect(page.locator('[data-cart-drawer]')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    const found = await page.evaluate(
      () =>
        (window as Window & { __cspViolations?: Array<{ directive: string; blockedURI: string }> })
          .__cspViolations ?? [],
    );
    for (const v of found) violations.push({ pageUrl: route, ...v });
  }

  expect(violations).toEqual([]);
});

test('POST /api/v1/reservations enforces body cap (413), content-type (415), and same-origin (403)', async ({
  request,
}) => {
  const oversized = await request.post('/api/v1/reservations', {
    headers: { 'Content-Type': 'application/json' },
    data: { pad: 'x'.repeat(9000) },
  });
  expect(oversized.status()).toBe(413);

  const wrongType = await request.post('/api/v1/reservations', {
    headers: { 'Content-Type': 'text/plain' },
    data: 'plain-text',
  });
  expect(wrongType.status()).toBe(415);

  const crossSite = await request.post('/api/v1/reservations', {
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://evil.example',
      'Sec-Fetch-Site': 'cross-site',
    },
    data: { items: [] },
  });
  expect(crossSite.status()).toBe(403);
});
