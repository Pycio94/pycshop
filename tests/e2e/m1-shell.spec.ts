import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const routesToAudit = ['/', '/404', '/dev/components'];

for (const route of routesToAudit) {
  test(`axe-core WCAG 2.1 AA audit passes on ${route}`, async ({ page }) => {
    await page.goto(route);
    await expect(page.locator('main')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    const seriousOrCritical = results.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );
    expect(seriousOrCritical).toEqual([]);
  });
}

test('zero CLS and zero horizontal overflow across mobile, tablet, and desktop', async ({
  page,
}) => {
  for (const viewport of [
    { width: 320, height: 640 },
    { width: 360, height: 740 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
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
    expect(metrics.cls).toBe(0);
  }
});

test('logical keyboard navigation, dialog focus return, and reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/dev/components');

  // First Tab lands on skip link
  await page.keyboard.press('Tab');
  await expect(page.locator('.skip-link')).toBeFocused();

  // Reduced motion keeps reveal section immediately visible
  const revealSection = page.locator('[data-reveal]').first();
  await expect(revealSection).toHaveCSS('opacity', '1');

  // Dialog opens with showModal(), closes on Esc, and returns focus to opener
  const opener = page.locator('#dev-open-dialog');
  await opener.focus();
  await opener.press('Enter');
  const dialog = page.locator('#dev-sample-dialog');
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
});
