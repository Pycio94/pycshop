import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const LEGAL_ROUTES = [
  '/regulamin',
  '/polityka-prywatnosci',
  '/cookies',
  '/dostawa-i-zwroty',
] as const;

test('all 4 Polish legal pages render full content, zero stub copy, zero 360px overflow, and pass axe', async ({
  page,
}) => {
  const analyticsRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('cloudflareinsights.com') || url.includes('google-analytics.com')) {
      analyticsRequests.push(url);
    }
  });

  await page.setViewportSize({ width: 360, height: 800 });

  for (const route of LEGAL_ROUTES) {
    await page.goto(route);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('[data-legal-placeholder-notice]')).toBeVisible();
    const bodyText = await page.locator('article').innerText();
    expect(bodyText).not.toContain('bramka G3');
    expect(bodyText).toContain('2026-12-21-v1');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `overflow on ${route}`).toBeLessThanOrEqual(0);

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')),
      `axe violations on ${route}`,
    ).toEqual([]);
  }

  // Footer strictly-necessary notice links to /cookies and zero analytics scripts load
  const consentSlot = page.locator('[data-consent-slot]');
  await expect(consentSlot).toContainText('niezbędnych plików cookie');
  await expect(consentSlot.locator('a[href="/cookies"]')).toBeVisible();
  expect(analyticsRequests).toEqual([]);
});

test('product pages show GPSR decorative PLA safety notice and magnet warning', async ({
  page,
}) => {
  await page.goto('/produkty/mikolaj-crash');
  await expect(page.locator('[data-gpsr-safety]')).toBeVisible();
  await expect(page.locator('[data-gpsr-safety]')).toContainText('55°C');
  await expect(page.locator('[data-gpsr-magnet-warning]')).toBeVisible();
  await expect(page.locator('[data-gpsr-magnet-warning]')).toContainText('10 × 2 mm');
});

test('/kasa displays "Zamawiam z obowiązkiem zapłaty", blocks unchecked terms, and API validates acceptedTerms', async ({
  page,
  request,
}) => {
  const now = Date.now();
  await page.route('**/api/v1/reservations/current', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: now,
        reservation: {
          id: 'res-m14-legal',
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

  await page.goto('/kasa');
  const payBtn = page.locator('[data-checkout-pay-btn]');
  await expect(payBtn).toContainText('Zamawiam z obowiązkiem zapłaty');

  const termsCheckbox = page.locator('#checkout-acceptedTerms');
  await expect(termsCheckbox).not.toBeChecked();

  await page.locator('#checkout-fullName').fill('Jan Kowalski');
  await page.locator('#checkout-email').fill('jan@example.pl');
  await page.locator('#checkout-phone').fill('501234567');
  await page.locator('#checkout-lockerCode').fill('WAW01A');

  await payBtn.click();
  await expect(page.locator('[data-checkout-error-summary]')).toBeVisible();
  await expect(page.locator('[data-checkout-error-summary]')).toContainText('Regulamin');

  // Server-side validation rejects missing acceptedTerms with 400 VALIDATION_FAILED
  const apiRes = await request.post('/api/v1/checkout', {
    data: {
      fullName: 'Jan Kowalski',
      email: 'jan@example.pl',
      phone: '501234567',
      shippingMethod: 'inpost_locker',
      shippingData: { lockerCode: 'WAW01A' },
    },
  });
  expect(apiRes.status()).toBe(400);
  const body = (await apiRes.json()) as { error: { code: string } };
  expect(body.error.code).toBe('VALIDATION_FAILED');
});
