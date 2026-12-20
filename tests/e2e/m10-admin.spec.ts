import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const adminPageRoutes = [
  '/admin',
  '/admin/orders',
  '/admin/orders/01TEST',
  '/admin/stock',
  '/admin/waitlist',
  '/admin/audit',
];

const adminApiGetRoutes = ['/api/admin/orders', '/api/admin/audit', '/api/admin/waitlist/export'];

const adminApiPostRoutes = ['/api/admin/stock', '/api/admin/drop', '/api/admin/waitlist/alert'];

test('every /admin/* page and /api/admin/* route fails closed with 403 and no-store when unauthenticated or forged', async ({
  request,
}) => {
  for (const route of adminPageRoutes) {
    const res = await request.get(route);
    expect(res.status(), `${route} without JWT`).toBe(403);
    expect(res.headers()['cache-control']).toBe('no-store');
    expect(res.headers()['x-robots-tag']).toContain('noindex');

    const forged = await request.get(route, {
      headers: { 'Cf-Access-Jwt-Assertion': 'forged.invalid.jwt' },
    });
    expect(forged.status(), `${route} with forged JWT`).toBe(403);
  }

  for (const route of adminApiGetRoutes) {
    const res = await request.get(route);
    expect(res.status(), `${route} without JWT`).toBe(403);
    expect(res.headers()['cache-control']).toBe('no-store');
  }

  for (const route of adminApiPostRoutes) {
    const res = await request.post(route, { data: { action: 'toggle_sales' } });
    expect(res.status(), `${route} without JWT`).toBe(403);
    expect(res.headers()['cache-control']).toBe('no-store');
  }
});

test('/dev/admin-preview is mobile-usable at 360px with zero overflow and passes axe WCAG 2.1 AA', async ({
  page,
}) => {
  for (const viewport of [
    { width: 360, height: 740 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/dev/admin-preview');
    await expect(page.locator('main')).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, `overflow at ${viewport.width}px`).toBe(false);
  }

  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious).toEqual([]);
});
