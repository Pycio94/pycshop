import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('/zamowienie/[token] returns 404 with privacy headers and passes axe WCAG 2.1 AA', async ({
  page,
}) => {
  const response = await page.goto('/zamowienie/invalid-order-token-123456');
  expect(response?.status()).toBe(404);
  expect(response?.headers()['cache-control']).toBe('no-store');
  expect(response?.headers()['referrer-policy']).toBe('no-referrer');
  expect(response?.headers()['x-robots-tag']).toContain('noindex');

  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious).toEqual([]);
});

test('GET /api/v1/orders/[token] and POST /api/v1/webhooks/payments enforce contracts', async ({
  request,
}) => {
  const orderRes = await request.get('/api/v1/orders/invalid-order-token-123456');
  expect(orderRes.status()).toBe(404);
  expect(orderRes.headers()['cache-control']).toBe('no-store');

  const badWebhook = await request.post('/api/v1/webhooks/payments', {
    data: { invalid: true },
  });
  expect(badWebhook.status()).toBe(400);

  const unknownRef = await request.post('/api/v1/webhooks/payments', {
    data: {
      eventId: 'evt-e2e-unknown-1',
      type: 'payment.succeeded',
      providerRef: 'fake_pay_missing_ref',
    },
  });
  expect(unknownRef.status()).toBe(200);
  const body = (await unknownRef.json()) as { ok: boolean; outcome: string };
  expect(body.ok).toBe(true);
});
