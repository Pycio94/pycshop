import { expect, test } from '@playwright/test';

test('live /api/v1/drop and /api/v1/stock endpoints return valid JSON with serverNow', async ({
  request,
}) => {
  const dropRes = await request.get('/api/v1/drop');
  expect(dropRes.status()).toBe(200);
  const dropData = (await dropRes.json()) as { serverNow: number; state: string };
  expect(typeof dropData.serverNow).toBe('number');
  expect(['none', 'upcoming', 'live', 'paused', 'sold_out', 'closed']).toContain(dropData.state);

  const stockRes = await request.get('/api/v1/stock');
  expect(stockRes.status()).toBe(200);
  const stockData = (await stockRes.json()) as {
    serverNow: number;
    state: string;
    variants: Record<string, unknown>;
  };
  expect(typeof stockData.serverNow).toBe('number');
  expect(typeof stockData.variants).toBe('object');
});

test('upcoming drop flips to live within ~2s without reload and shows StockBadge', async ({
  page,
}) => {
  let opensAtMs = 0;

  await page.route('**/api/v1/drop', async (route) => {
    const now = Date.now();
    if (!opensAtMs) opensAtMs = now + 1200;
    const isLive = now >= opensAtMs;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: now,
        state: isLive ? 'live' : 'upcoming',
        onlyHeld: false,
        drop: {
          id: 'drop-01-swiateczny-crash',
          slug: 'drop-01-swiateczny-crash',
          title: 'Drop #01 — Świąteczny Crash',
          opensAt: opensAtMs,
          closesAt: opensAtMs + 3_600_000,
          maxItemsPerOrder: 3,
          holdMinutes: 10,
        },
      }),
    });
  });

  await page.route('**/api/v1/stock', async (route) => {
    const now = Date.now();
    if (!opensAtMs) opensAtMs = now + 1200;
    const isLive = now >= opensAtMs;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: now,
        dropId: 'drop-01-swiateczny-crash',
        state: isLive ? 'live' : 'upcoming',
        onlyHeld: false,
        variants: {
          'prod-mikolaj-crash:std-mag': {
            id: 'prod-mikolaj-crash:std-mag',
            sku: 'D01-MIKOLAJ-STD-MAG',
            priceMinor: 4900,
            state: isLive ? 'low' : 'in_stock',
            remainingExact: isLive ? 1 : null,
            maxPerOrder: 1,
          },
        },
      }),
    });
  });

  await page.goto('/produkty/mikolaj-crash');

  const actionBtn = page.locator('[data-variant-action]').first();
  await actionBtn.scrollIntoViewIfNeeded();
  const variantIsland = actionBtn.locator('xpath=ancestor::astro-island');
  await expect(variantIsland).not.toHaveAttribute('ssr', '');
  await expect(actionBtn).toBeDisabled();

  // Wait for automatic live transition without page reload
  await expect(actionBtn).toBeEnabled({ timeout: 5000 });
  await expect(page.locator('[data-stock-badge="low"]').first()).toContainText('Ostatnia sztuka');
});

test('polling stops when drop is sold_out (no holds) and hydration keeps CLS <= 0.02', async ({
  page,
}) => {
  let dropCalls = 0;

  await page.route('**/api/v1/drop', async (route) => {
    dropCalls += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: Date.now(),
        state: 'sold_out',
        onlyHeld: false,
        drop: {
          id: 'drop-01-swiateczny-crash',
          slug: 'drop-01-swiateczny-crash',
          title: 'Drop #01 — Świąteczny Crash',
          opensAt: Date.now() - 60_000,
          closesAt: Date.now() + 3_600_000,
          maxItemsPerOrder: 3,
          holdMinutes: 10,
        },
      }),
    });
  });

  await page.route('**/api/v1/stock', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: Date.now(),
        dropId: 'drop-01-swiateczny-crash',
        state: 'sold_out',
        onlyHeld: false,
        variants: {},
      }),
    });
  });

  await page.goto('/');
  await page.waitForTimeout(500);
  const callsAfterLoad = dropCalls;
  expect(callsAfterLoad).toBeGreaterThanOrEqual(1);

  await page.waitForTimeout(2000);
  expect(dropCalls).toBe(callsAfterLoad);

  const cls = await page.evaluate(() => {
    const entries = performance.getEntriesByType('layout-shift') as unknown as Array<{
      value: number;
      hadRecentInput: boolean;
    }>;
    return entries.filter((e) => !e.hadRecentInput).reduce((sum, e) => sum + e.value, 0);
  });
  expect(cls).toBeLessThanOrEqual(0.02);
});
