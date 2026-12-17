import { expect, test } from '@playwright/test';

test('renders Polish placeholder home page and healthy D1 API', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
  await expect(page.getByRole('heading', { name: 'pycshop' })).toBeVisible();

  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(response.headers()['x-content-type-options']).toBe('nosniff');

  const body = (await response.json()) as {
    ok: boolean;
    db: string;
    environment: string;
    durationMs: number;
  };
  expect(body.ok).toBe(true);
  expect(body.db).toBe('ok');
  expect(body.durationMs).toBeGreaterThanOrEqual(0);
});
