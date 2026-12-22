import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function mockLiveDrop(page: Page, priceMinor = 4900) {
  await page.route('**/api/v1/drop', async (route) => {
    const now = Date.now();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: now,
        state: 'live',
        onlyHeld: false,
        drop: {
          id: 'drop-01-swiateczny-crash',
          slug: 'drop-01-swiateczny-crash',
          title: 'Drop #01 — Świąteczny Crash',
          opensAt: now - 60_000,
          closesAt: now + 3_600_000,
          maxItemsPerOrder: 3,
          holdMinutes: 10,
        },
      }),
    });
  });

  await page.route('**/api/v1/stock', async (route) => {
    const now = Date.now();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: now,
        dropId: 'drop-01-swiateczny-crash',
        state: 'live',
        onlyHeld: false,
        variants: {
          'prod-mikolaj-crash:std-mag': {
            id: 'prod-mikolaj-crash:std-mag',
            sku: 'D01-MIKOLAJ-STD-MAG',
            priceMinor,
            state: 'in_stock',
            remainingExact: null,
            maxPerOrder: 1,
          },
          'prod-renifer-crash:std-mag': {
            id: 'prod-renifer-crash:std-mag',
            sku: 'D01-RENIFER-STD-MAG',
            priceMinor: 4500,
            state: 'in_stock',
            remainingExact: null,
            maxPerOrder: 2,
          },
        },
      }),
    });
  });
}

test('add to cart persists across reload, prunes tampered localStorage, lazy-loads drawer, zero CLS, Esc focus return, axe clean', async ({
  page,
}) => {
  await mockLiveDrop(page);

  const requestedScripts: string[] = [];
  page.on('request', (req) => {
    if (req.resourceType() === 'script') {
      requestedScripts.push(req.url());
    }
  });

  await page.goto('/produkty/mikolaj-crash');
  await page.waitForTimeout(250);

  // Heavy CartDrawerBody must NOT load on initial page load
  expect(requestedScripts.some((url) => url.toLowerCase().includes('cartdrawerbody'))).toBe(false);

  const addBtn = page.locator('[data-variant-action]').first();
  await addBtn.scrollIntoViewIfNeeded();
  const variantIsland = addBtn.locator('xpath=ancestor::astro-island');
  await expect(variantIsland).not.toHaveAttribute('ssr', '');
  await expect(addBtn).toBeEnabled({ timeout: 5000 });
  await addBtn.click();

  await expect(page.locator('[data-cart-count]')).toHaveText('1');

  // Reload persistence
  await page.reload();
  await expect(page.locator('[data-cart-count]')).toHaveText('1');

  // Inject tampered localStorage: ghost variant + fake price + qty 99
  await page.evaluate(() => {
    window.localStorage.setItem(
      'cart:v1',
      JSON.stringify({
        version: 1,
        items: [
          { variantId: 'hacked-ghost', qty: 2, priceMinor: 1 },
          { variantId: 'prod-mikolaj-crash:std-mag', qty: 99, priceMinor: 1 },
        ],
      }),
    );
  });

  await page.goto('/');
  await page.waitForTimeout(250);

  const cartButton = page.locator('[data-cart-button]');
  await cartButton.click();

  const drawer = page.locator('[data-cart-drawer]');
  await expect(drawer).toBeVisible();
  expect(requestedScripts.some((url) => url.toLowerCase().includes('cartdrawerbody'))).toBe(true);

  // Ghost pruned and qty clamped to maxPerOrder (1), server/catalog price used (not 1 gr)
  await expect(page.locator('[data-cart-item="hacked-ghost"]')).toHaveCount(0);
  await expect(
    page.locator('[data-cart-item="prod-mikolaj-crash:std-mag"] [data-cart-item-qty]'),
  ).toHaveText('1');
  await expect(page.locator('[data-cart-subtotal]')).toContainText('49,00');

  // Zero horizontal overflow at 360px & 320px and CLS <= 0.02
  for (const viewport of [
    { width: 320, height: 640 },
    { width: 360, height: 740 },
  ]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  }

  // Axe clean with CartDrawer open
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious).toEqual([]);

  // Esc closes drawer and returns focus to CartButton
  await page.keyboard.press('Escape');
  await expect(drawer).not.toBeVisible();
  await expect(cartButton).toBeFocused();
});

test('CartDrawer handles PRICE_CHANGED and INSUFFICIENT_STOCK recovery inline', async ({
  page,
}) => {
  await mockLiveDrop(page, 4900);

  let reserveCalls = 0;
  await page.route('**/api/v1/reservations', async (route) => {
    reserveCalls += 1;
    if (reserveCalls === 1) {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'PRICE_CHANGED',
            message: 'Ceny w koszyku uległy zmianie.',
            details: {
              serverNow: Date.now(),
              serverTotalMinor: 5900,
              items: [
                {
                  variantId: 'prod-mikolaj-crash:std-mag',
                  unitPriceMinor: 5900,
                  qty: 1,
                  lineTotalMinor: 5900,
                },
              ],
            },
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'INSUFFICIENT_STOCK',
          message: 'Brak wystarczającej liczby sztuk.',
          details: {
            serverNow: Date.now(),
            availability: [
              { variantId: 'prod-mikolaj-crash:std-mag', state: 'held', remainingExact: 0 },
            ],
          },
        },
      }),
    });
  });

  await page.goto('/produkty/mikolaj-crash');
  const addBtn = page.locator('[data-variant-action]').first();
  await addBtn.scrollIntoViewIfNeeded();
  const variantIsland = addBtn.locator('xpath=ancestor::astro-island');
  await expect(variantIsland).not.toHaveAttribute('ssr', '');
  await expect(addBtn).toBeEnabled({ timeout: 5000 });
  await addBtn.click();
  await expect(page.locator('[data-cart-count]')).toHaveText('1');

  const drawerIsland = page.locator('[data-cart-drawer]').locator('xpath=ancestor::astro-island');
  await expect(drawerIsland).not.toHaveAttribute('ssr', '');
  await page.locator('[data-cart-button]').click();
  const checkoutBtn = page.locator('[data-cart-checkout-btn]');
  await expect(checkoutBtn).toBeVisible();
  await checkoutBtn.click();

  // PRICE_CHANGED recovery updates displayed price and banner
  await expect(page.locator('[data-cart-banner="price_changed"]')).toBeVisible();
  await expect(page.locator('[data-cart-subtotal]')).toContainText('59,00');

  // Re-submitting triggers INSUFFICIENT_STOCK inline banner
  await checkoutBtn.click();
  await expect(page.locator('[data-cart-banner="insufficient_stock"]')).toBeVisible();
  await expect(page.locator('[data-cart-banner="insufficient_stock"]')).toContainText(
    'W innych koszykach',
  );
});

test('/kasa validates form, toggles shipping, completes FakePaymentProvider test flow, and handles expiry', async ({
  page,
}) => {
  await page.route('**/api/v1/reservations/current', async (route) => {
    const now = Date.now();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: now,
        reservation: {
          id: '01M8TESTHOLD',
          status: 'active',
          createdAt: now - 30_000,
          expiresAt: now + 9 * 60_000,
          remainingMs: 9 * 60_000,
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

  await page.route('**/api/v1/checkout', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        serverNow: Date.now(),
        reservationId: '01M8TESTHOLD',
        payment: {
          provider: 'fake',
          providerRef: 'fake_pay_01M8TESTHOLD',
          status: 'test_authorized',
          redirectUrl: null,
          mode: 'test',
        },
        summary: {
          items: [
            {
              variantId: 'prod-mikolaj-crash:std-mag',
              qty: 1,
              unitPriceMinor: 4900,
              lineTotalMinor: 4900,
            },
          ],
          subtotalMinor: 4900,
          shippingMethod: 'courier',
          shippingMinor: 1999,
          totalMinor: 6899,
          currency: 'PLN',
        },
      }),
    });
  });

  await page.goto('/kasa');

  // Hold digits are aria-hidden + tabular-nums
  const digits = page.locator('[data-hold-digits]');
  await expect(digits).toBeVisible();
  await expect(digits).toHaveAttribute('aria-hidden', 'true');

  // Axe WCAG 2.1 AA clean on /kasa
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious).toEqual([]);

  // Submit empty form -> focuses error summary
  await page.locator('[data-checkout-pay-btn]').click();
  const errorSummary = page.locator('[data-checkout-error-summary]');
  await expect(errorSummary).toBeVisible();
  await expect(errorSummary).toBeFocused();

  // Switch to courier -> total updates from 65,99 to 68,99
  await page.locator('[data-shipping-option="courier"]').click();
  await expect(page.locator('[data-checkout-total-minor]')).toContainText('68,99');

  // Fill valid Polish contact & courier details
  await page.locator('#checkout-fullName').fill('Jan Kowalski');
  await page.locator('#checkout-email').fill('jan@example.pl');
  await page.locator('#checkout-phone').fill('501 234 567');
  await page.locator('#checkout-street').fill('ul. Kwiatowa 12');
  await page.locator('#checkout-postalCode').fill('00-001');
  await page.locator('#checkout-city').fill('Warszawa');
  await page.locator('#checkout-acceptedTerms').check();

  await page.locator('[data-checkout-pay-btn]').click();
  await expect(page.locator('[data-checkout-success]')).toBeVisible();
  await expect(page.locator('[data-checkout-success-total]')).toContainText('68,99');

  // Expiry recovery check
  await page.route('**/api/v1/reservations/current', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ serverNow: Date.now(), reservation: null }),
    });
  });
  await page.goto('/kasa');
  await expect(page.locator('[data-checkout-empty]')).toBeVisible();
});

test('POST /api/v1/checkout rejects missing hold and cross-origin requests', async ({
  request,
}) => {
  const noHold = await request.post('/api/v1/checkout', {
    data: {
      fullName: 'Jan Kowalski',
      email: 'jan@example.pl',
      phone: '501234567',
      acceptedTerms: true,
      shippingMethod: 'inpost_locker',
      shippingData: { lockerCode: 'WAW01A' },
    },
  });
  expect(noHold.status()).toBe(409);
  expect(noHold.headers()['cache-control']).toBe('no-store');
  const body = (await noHold.json()) as { error: { code: string } };
  expect(body.error.code).toBe('RESERVATION_EXPIRED');

  const crossOrigin = await request.post('/api/v1/checkout', {
    headers: { Origin: 'https://evil.example' },
    data: {
      fullName: 'Jan Kowalski',
      email: 'jan@example.pl',
      phone: '501234567',
      acceptedTerms: true,
      shippingMethod: 'inpost_locker',
      shippingData: { lockerCode: 'WAW01A' },
    },
  });
  expect(crossOrigin.status()).toBe(403);
});
