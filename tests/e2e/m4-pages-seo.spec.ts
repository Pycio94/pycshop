import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const axeRoutes = [
  '/produkty/mikolaj-crash',
  '/archiwum',
  '/archiwum/dynia-crash',
  '/archiwum/studium-swiatla-okiennego',
  '/o-mnie',
  '/regulamin',
];

for (const route of axeRoutes) {
  test(`axe-core WCAG 2.1 AA passes on ${route}`, async ({ page }) => {
    await page.goto(route);
    await expect(page.locator('h1')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    const seriousOrCritical = results.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );
    expect(seriousOrCritical).toEqual([]);
  });
}

test('zero horizontal overflow across viewports on product, archive, and about pages', async ({
  page,
}) => {
  for (const route of ['/produkty/mikolaj-crash', '/archiwum', '/o-mnie']) {
    for (const viewport of [
      { width: 320, height: 640 },
      { width: 360, height: 740 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `horizontal overflow on ${route} at ${viewport.width}px`).toBe(false);
    }
  }
});

test('SEO metadata, Open Graph, staging noindex, and JSON-LD validate on key templates', async ({
  page,
}) => {
  await page.goto('/produkty/mikolaj-crash');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    /\/produkty\/mikolaj-crash$/,
  );
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\S+/);
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'product');

  const jsonLdScripts = await page.locator('script[type="application/ld+json"]').allTextContents();
  expect(jsonLdScripts.length).toBeGreaterThanOrEqual(2);
  const parsed = jsonLdScripts.map((text) => JSON.parse(text) as Record<string, unknown>);
  expect(parsed.some((item) => item['@type'] === 'BreadcrumbList')).toBe(true);
  const productLd = parsed.find((item) => item['@type'] === 'Product');
  expect(productLd).toBeTruthy();
  expect(productLd?.offers).toBeTruthy();

  for (const route of ['/', '/archiwum', '/o-mnie']) {
    await page.goto(route);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\S+/);
    const scripts = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(scripts.length).toBeGreaterThanOrEqual(1);
    for (const raw of scripts) {
      expect(() => JSON.parse(raw)).not.toThrow();
    }
  }
});

test('#photos gallery viewer opens and closes on product and archive detail pages', async ({
  page,
}) => {
  for (const route of ['/produkty/mikolaj-crash', '/archiwum/studium-swiatla-okiennego']) {
    await page.goto(route);
    await expect(page.locator('#photos')).toBeVisible();
    const trigger = page.locator('#photos [data-gallery-trigger]').first();
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();

    const dialog = page.locator('dialog.pyc-gallery-dialog');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
  }
});

test('sitemap.xml and robots.txt enforce public-only indexing rules', async ({ request }) => {
  const sitemapRes = await request.get('/sitemap.xml');
  expect(sitemapRes.status()).toBe(200);
  expect(sitemapRes.headers()['content-type']).toContain('xml');
  const sitemap = await sitemapRes.text();
  expect(sitemap).toContain('/produkty/mikolaj-crash');
  expect(sitemap).toContain('/archiwum');
  expect(sitemap).toContain('/archiwum/dynia-crash');
  expect(sitemap).toContain('/o-mnie');
  expect(sitemap).not.toContain('/dev/');
  expect(sitemap).not.toContain('/admin');
  expect(sitemap).not.toContain('/api/');
  expect(sitemap).not.toContain('/kasa');

  const robotsRes = await request.get('/robots.txt');
  expect(robotsRes.status()).toBe(200);
  const robots = await robotsRes.text();
  expect(robots).toContain('Disallow: /');
});

test('internal link checker finds zero broken links across public routes', async ({
  page,
  request,
}) => {
  const pagesToCrawl = ['/', '/produkty/mikolaj-crash', '/archiwum', '/o-mnie', '/regulamin'];
  const discovered = new Set<string>();

  for (const route of pagesToCrawl) {
    await page.goto(route);
    const hrefs = await page
      .locator('a[href^="/"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('href') ?? ''));
    for (const href of hrefs) {
      const cleanPath = href.split('#')[0].split('?')[0];
      if (cleanPath) discovered.add(cleanPath);
    }
  }

  expect(discovered.size).toBeGreaterThan(5);
  for (const path of discovered) {
    const res = await request.get(path);
    expect(res.status(), `broken internal link: ${path}`).toBe(200);
  }
});
