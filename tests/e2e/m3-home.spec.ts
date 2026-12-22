import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('home page LCP preload, static hero, zero overflow, CLS <= 0.02, and axe WCAG 2.1 AA', async ({
  page,
}) => {
  await page.goto('/');

  // Hero LCP preload & eager high-priority cover image (never sticky)
  const preload = page.locator('link[rel="preload"][as="image"]');
  await expect(preload).toHaveAttribute('fetchpriority', 'high');
  const heroImg = page.locator('[data-hero-lcp="true"]');
  await expect(heroImg).toHaveAttribute('fetchpriority', 'high');
  await expect(heroImg).toHaveAttribute('loading', 'eager');

  const heroPosition = await page
    .locator('[data-hero-section]')
    .evaluate((el) => getComputedStyle(el).position);
  expect(heroPosition).not.toBe('sticky');

  for (const viewport of [
    { width: 320, height: 640 },
    { width: 360, height: 740 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(150);

    const metrics = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
      const entries = performance.getEntriesByType('layout-shift') as unknown as Array<{
        value: number;
        hadRecentInput: boolean;
      }>;
      const cls = entries
        .filter((entry) => !entry.hadRecentInput)
        .reduce((sum, entry) => sum + entry.value, 0);
      return { overflow, cls };
    });

    expect(metrics.overflow).toBe(false);
    expect(metrics.cls).toBeLessThanOrEqual(0.02);
  }

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const seriousOrCritical = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(seriousOrCritical).toEqual([]);
});

test('product cards render picture first, swap inline via thumbnails, and open GalleryViewer lazily', async ({
  page,
}) => {
  const requestedScripts: string[] = [];
  page.on('request', (req) => {
    if (req.resourceType() === 'script') {
      requestedScripts.push(req.url());
    }
  });

  await page.goto('/');
  await page.waitForTimeout(300);

  // Zero GalleryViewer JS on initial load
  expect(requestedScripts.some((url) => url.toLowerCase().includes('galleryviewer'))).toBe(false);

  const firstCard = page.locator('[data-product-chapter]').first();
  await firstCard.scrollIntoViewIfNeeded();

  // Picture-first vertical ordering: lead photo -> title -> variant selector
  const ordering = await firstCard.evaluate((card) => {
    const stage = card.querySelector('[data-product-stage]')?.getBoundingClientRect();
    const heading = card.querySelector('h2')?.getBoundingClientRect();
    const selector = card.querySelector('[data-variant-selector]')?.getBoundingClientRect();
    return {
      stageY: stage?.y ?? 0,
      headingY: heading?.y ?? 0,
      selectorY: selector?.y ?? 0,
    };
  });
  expect(ordering.stageY).toBeLessThan(ordering.headingY);
  expect(ordering.headingY).toBeLessThan(ordering.selectorY);

  // Clicking a thumbnail swaps the lead photo inline (without opening dialog)
  const secondThumb = firstCard.locator('[data-stage-thumb]').nth(1);
  await secondThumb.click();
  await expect(secondThumb).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('dialog.pyc-gallery-dialog')).not.toBeVisible();

  // Clicking the lead photo expand button opens GalleryViewer at Zdjęcie 2
  const stageOpener = firstCard.locator('[data-stage-open]');
  await expect(stageOpener).toHaveAttribute('data-gallery-index', '1');
  await stageOpener.click();

  const dialog = page.locator('dialog.pyc-gallery-dialog');
  await expect(dialog).toBeVisible();
  expect(requestedScripts.some((url) => url.toLowerCase().includes('galleryviewer'))).toBe(true);

  const live = dialog.locator('[data-gallery-live]');
  await expect(live).toContainText('Zdjęcie 2');

  await page.keyboard.press('Home');
  await expect(live).toContainText('Zdjęcie 1');

  await page.keyboard.press('ArrowRight');
  await expect(live).toContainText('Zdjęcie 2');

  await page.keyboard.press('End');
  await expect(live).toContainText('Zdjęcie 2');

  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(stageOpener).toBeFocused();
});

test('VariantSelector updates price and linked photo without scroll jump', async ({ page }) => {
  await page.goto('/');
  const firstCard = page.locator('[data-product-chapter]').first();
  const selector = firstCard.locator('[data-variant-selector]');
  await selector.scrollIntoViewIfNeeded();

  // Wait for VariantSelector's own Astro client:visible island hydration before clicking
  const variantIsland = selector.locator('xpath=ancestor::astro-island');
  await expect(variantIsland).not.toHaveAttribute('ssr', '');

  const priceEl = selector.locator('[data-variant-price]');
  const initialPrice = await priceEl.textContent();
  const beforeScrollY = await page.evaluate(() => window.scrollY);

  const secondRadio = selector.locator('[role="radio"]').nth(1);
  await secondRadio.click();
  await expect(secondRadio).toHaveAttribute('aria-checked', 'true');
  await expect(priceEl).not.toHaveText(initialPrice ?? '');

  const afterScrollY = await page.evaluate(() => window.scrollY);
  expect(Math.abs(afterScrollY - beforeScrollY)).toBeLessThanOrEqual(2);
});

test('reduced motion keeps hero static and all content visible', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.waitForTimeout(250);

  const heroPos = await page
    .locator('[data-hero-section]')
    .evaluate((el) => getComputedStyle(el).position);
  expect(heroPos).not.toBe('sticky');
  await expect(page.locator('[data-product-chapter]').first()).toBeVisible();
  await expect(page.locator('[data-reveal]').first()).toHaveCSS('opacity', '1');
});

test('dev states gallery renders all 6 drop states and passes axe', async ({ page }) => {
  await page.goto('/dev/states');

  for (const key of ['none', 'upcoming', 'live', 'paused', 'sold_out_held', 'sold_out', 'closed']) {
    await expect(page.locator(`[data-state-card="${key}"]`)).toBeVisible();
  }

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const seriousOrCritical = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(seriousOrCritical).toEqual([]);
});

test.describe('no-JS home page', () => {
  test.use({ javaScriptEnabled: false });

  test('renders full readable flow without JavaScript', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('[data-drop-header]')).toBeVisible();
    await expect(page.locator('[data-product-chapter]').first()).toBeVisible();
    await expect(page.locator('[data-stage-thumb]').first()).toHaveAttribute('href', /\S+/);
  });
});
