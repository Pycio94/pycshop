import { expect, test } from '@playwright/test';

test('reservation API enforces validation, no-store, and X-Request-Id headers', async ({
  request,
}) => {
  const getRes = await request.get('/api/v1/reservations/current');
  expect(getRes.status()).toBe(200);
  expect(getRes.headers()['cache-control']).toBe('no-store');
  expect(getRes.headers()['x-request-id']).toBeTruthy();
  const getBody = (await getRes.json()) as { serverNow: number; reservation: unknown };
  expect(typeof getBody.serverNow).toBe('number');
  expect(getBody.reservation).toBeNull();

  const delRes = await request.delete('/api/v1/reservations/current');
  expect(delRes.status()).toBe(200);
  const delBody = (await delRes.json()) as { ok: boolean; released: boolean };
  expect(delBody.ok).toBe(true);
  expect(delBody.released).toBe(false);

  // Missing Turnstile token should fail with 403 BOT_CHECK_FAILED
  const botFailRes = await request.post('/api/v1/reservations', {
    data: { items: [{ variantId: 'prod-mikolaj-crash:std-mag', qty: 1 }] },
  });
  expect(botFailRes.status()).toBe(403);
  expect(botFailRes.headers()['cache-control']).toBe('no-store');
  const botFailBody = (await botFailRes.json()) as { error: { code: string } };
  expect(botFailBody.error.code).toBe('BOT_CHECK_FAILED');
});
