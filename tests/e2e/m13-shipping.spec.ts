import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('/kasa InPost locker picker dialog selects locker, restores focus, passes axe at 360px, and / never loads geowidget', async ({
  page,
}) => {
  const externalUrls: string[] = [];
  page.on('request', (req) => {
    externalUrls.push(req.url());
  });

  await page.goto('/');
  await page.waitForTimeout(250);
  expect(externalUrls.some((url) => url.includes('geowidget.inpost.pl'))).toBe(false);

  const now = Date.now();
  await page.route('**/api/v1/reservations/current', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: now,
        reservation: {
          id: 'res-m13-e2e',
          status: 'active',
          createdAt: now,
          expiresAt: now + 600_000,
          remainingMs: 600_000,
          items: [
            {
              variantId: 'prod-prezent-crash:czerw',
              qty: 1,
              unitPriceMinor: 2900,
              lineTotalMinor: 2900,
            },
          ],
          subtotalMinor: 2900,
          maxParcelSize: 'XS',
          totalWeightG: 35,
          freeLockerShippingThresholdMinor: 20_000,
          shippingOptions: [
            {
              method: 'inpost_locker',
              parcelSize: 'XS',
              priceMinor: 1199,
              originalPriceMinor: 1199,
              freeShippingApplied: false,
              currency: 'PLN',
            },
            {
              method: 'courier',
              parcelSize: 'XS',
              priceMinor: 1499,
              originalPriceMinor: 1499,
              freeShippingApplied: false,
              currency: 'PLN',
            },
          ],
          currency: 'PLN',
        },
      }),
    });
  });

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/kasa');

  await expect(page.locator('[data-checkout-shipping-minor]')).toContainText('11,99');
  await expect(page.locator('[data-free-shipping-banner]')).toContainText('171,00');

  const openBtn = page.locator('[data-inpost-open-btn]');
  await openBtn.click();

  const dialog = page.locator('[data-inpost-dialog]');
  await expect(dialog).toBeVisible();

  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual(
    [],
  );

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await page.locator('[data-inpost-preset="KRA12M"]').click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('#checkout-lockerCode')).toHaveValue('KRA12M');
  await expect(page.locator('[data-inpost-selected-address]')).toContainText('ul. Pawia 5');
  await expect(openBtn).toBeFocused();
});
