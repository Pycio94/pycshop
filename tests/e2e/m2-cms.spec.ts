import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('serves static /catalog.json with Appendix C products and zero runtime Sanity calls', async ({
  page,
  request,
}) => {
  await page.route('**/*sanity.io/**', (route) => route.abort());

  const res = await request.get('/catalog.json');
  expect(res.status()).toBe(200);
  const catalog = (await res.json()) as {
    drop: { slug: string } | null;
    variants: Record<string, { sku: string; priceMinor: number }>;
  };
  expect(catalog.drop?.slug).toBe('drop-01-swiateczny-crash');
  expect(Object.keys(catalog.variants)).toHaveLength(8);
  expect(catalog.variants['prod-mikolaj-crash:std-mag'].priceMinor).toBe(4900);

  await page.goto('/dev/components');
  await expect(page.getByRole('heading', { name: 'Mikołaj', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Renifer', exact: true })).toBeVisible();

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const seriousOrCritical = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(seriousOrCritical).toEqual([]);
});
