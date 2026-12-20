import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('home page WaitlistForm validates email, submits cleanly, and shows uniform confirmation', async ({
  page,
}) => {
  await page.route('**/api/v1/waitlist', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        message:
          'Jeśli ten adres może zostać zapisany, wysłaliśmy wiadomość z prośbą o potwierdzenie.',
      }),
    });
  });

  await page.goto('/');
  const form = page.locator('[data-waitlist-form]');
  await form.scrollIntoViewIfNeeded();
  const island = form.locator('xpath=ancestor::astro-island');
  await expect(island).not.toHaveAttribute('ssr', '');

  // Invalid email shows accessible error
  await page.locator('#waitlist-email').fill('not-an-email');
  await page.locator('[data-waitlist-submit]').click();
  await expect(page.locator('[data-waitlist-error]')).toBeVisible();

  // Valid email displays uniform confirmation message
  await page.locator('#waitlist-email').fill('test@example.pl');
  await page.locator('[data-waitlist-submit]').click();
  await expect(page.locator('[data-waitlist-success]')).toContainText('Jeśli ten adres');
});

test('/lista/potwierdz and /lista/wypisz enforce security headers, button-only POST, and pass axe', async ({
  page,
}) => {
  const confirmResp = await page.goto('/lista/potwierdz?token=invalid_test_token_123456');
  expect(confirmResp?.status()).toBe(200);
  expect(confirmResp?.headers()['cache-control']).toBe('no-store');
  expect(confirmResp?.headers()['referrer-policy']).toBe('no-referrer');
  expect(confirmResp?.headers()['x-robots-tag']).toContain('noindex');

  const axeConfirm = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    axeConfirm.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
  ).toEqual([]);

  // Mock POST success to verify button triggers POST cleanly
  await page.route('**/api/v1/waitlist/confirm', async (route) => {
    expect(route.request().method()).toBe('POST');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: 'confirmed' }),
    });
  });

  await page.locator('[data-waitlist-action-btn]').click();
  await expect(page.locator('[data-waitlist-action-done]')).toBeVisible();

  const unsubResp = await page.goto('/lista/wypisz?token=invalid_test_token_123456');
  expect(unsubResp?.status()).toBe(200);
  expect(unsubResp?.headers()['cache-control']).toBe('no-store');
  expect(unsubResp?.headers()['referrer-policy']).toBe('no-referrer');
  expect(unsubResp?.headers()['x-robots-tag']).toContain('noindex');

  const axeUnsub = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    axeUnsub.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
  ).toEqual([]);
});

test('RFC 8058 one-click POST /api/v1/waitlist/unsubscribe bypasses Origin check and validates token', async ({
  request,
}) => {
  const res = await request.post('/api/v1/waitlist/unsubscribe?token=invalid_tok_123456789', {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    data: 'List-Unsubscribe=One-Click',
  });
  expect(res.status()).toBe(400);
  expect(res.headers()['cache-control']).toBe('no-store');
  const body = (await res.json()) as { error: { code: string } };
  expect(body.error.code).toBe('VALIDATION_FAILED');
});
