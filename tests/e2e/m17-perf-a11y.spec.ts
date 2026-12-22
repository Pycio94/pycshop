import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const ALL_TEMPLATES = [
  '/',
  '/produkty/mikolaj-crash',
  '/archiwum',
  '/o-mnie',
  '/regulamin',
  '/polityka-prywatnosci',
  '/cookies',
  '/dostawa-i-zwroty',
  '/kasa',
  '/zamowienie/invalid-token-12345678',
  '/lista/potwierdz',
  '/lista/wypisz',
] as const;

test('4x CPU throttled mobile scroll keeps static hero, CLS <= 0.02, LCP <= 2000ms, and idle animations = 0', async ({
  page,
}) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  await page.addInitScript(() => {
    const win = window as Window & {
      __perfStats?: { cls: number; lcp: number; maxLongTask: number };
    };
    win.__perfStats = { cls: 0, lcp: 0, maxLongTask: 0 };

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as unknown as { value: number; hadRecentInput: boolean };
          if (!shift.hadRecentInput) {
            win.__perfStats!.cls += shift.value;
          }
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {
      // Ignore unsupported observer types
    }

    try {
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) win.__perfStats!.lcp = last.startTime;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {
      // Ignore unsupported observer types
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > win.__perfStats!.maxLongTask) {
            win.__perfStats!.maxLongTask = entry.duration;
          }
        }
      }).observe({ type: 'longtask', buffered: true });
    } catch {
      // Ignore unsupported observer types
    }
  });

  await page.setViewportSize({ width: 360, height: 740 });
  for (const route of ['/', '/produkty/mikolaj-crash']) {
    await page.goto(route);
    await page.waitForTimeout(300);

    const hasStickyStage = await page.evaluate(() => {
      const hero = document.querySelector('[data-hero-section]');
      const stage = document.querySelector('[data-product-stage]');
      const heroSticky = hero ? getComputedStyle(hero).position === 'sticky' : false;
      const stageSticky = stage ? getComputedStyle(stage).position === 'sticky' : false;
      return heroSticky || stageSticky;
    });
    expect(hasStickyStage, `sticky media stage on ${route}`).toBe(false);

    const maxScroll = await page.evaluate(() =>
      Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
    );
    for (let y = 0; y <= maxScroll; y += 320) {
      await page.evaluate((pos) => window.scrollTo(0, pos), y);
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(750);

    const stats = await page.evaluate(() => {
      const win = window as Window & {
        __perfStats?: { cls: number; lcp: number; maxLongTask: number };
      };
      const runningAnimations = document
        .getAnimations()
        .filter((anim) => anim.playState === 'running').length;
      return {
        cls: win.__perfStats?.cls ?? 0,
        lcp: win.__perfStats?.lcp ?? 0,
        runningAnimations,
      };
    });

    expect(stats.cls, `CLS on ${route}`).toBeLessThanOrEqual(0.02);
    expect(stats.lcp, `LCP on ${route}`).toBeLessThanOrEqual(2000);
    expect(stats.runningAnimations, `idle running animations on ${route}`).toBe(0);
  }
});

test('short viewport (< 600px / 200% zoom) keeps hero/product stages static and zero overflow', async ({
  page,
}) => {
  const viewports = [
    { width: 640, height: 360 },
    { width: 320, height: 568 },
  ];

  for (const vp of viewports) {
    await page.setViewportSize(vp);
    for (const route of ['/', '/produkty/mikolaj-crash']) {
      await page.goto(route);
      await page.waitForTimeout(250);

      const result = await page.evaluate(() => {
        const hero = document.querySelector('[data-hero-section]');
        const stage = document.querySelector('[data-product-stage]');
        const heroPos = hero ? getComputedStyle(hero).position : 'none';
        const stagePos = stage ? getComputedStyle(stage).position : 'none';
        const overflow =
          document.documentElement.scrollWidth - document.documentElement.clientWidth;
        return { heroPos, stagePos, overflow };
      });

      expect(result.heroPos, `hero position at ${vp.width}x${vp.height} on ${route}`).not.toBe(
        'sticky',
      );
      expect(result.stagePos, `stage position at ${vp.width}x${vp.height} on ${route}`).not.toBe(
        'sticky',
      );
      expect(
        result.overflow,
        `overflow at ${vp.width}x${vp.height} on ${route}`,
      ).toBeLessThanOrEqual(0);
    }
  }
});

test('WCAG 1.4.12 text-spacing override keeps zero horizontal overflow at 360px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });

  for (const route of ['/', '/produkty/mikolaj-crash', '/regulamin', '/kasa']) {
    await page.goto(route);
    // Apply WCAG 1.4.12 text-spacing overrides via element styles (respects strict style-src-elem CSP).
    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        el.style.setProperty('line-height', '1.5', 'important');
        el.style.setProperty('letter-spacing', '0.12em', 'important');
        el.style.setProperty('word-spacing', '0.16em', 'important');
        if (el.tagName === 'P') {
          el.style.setProperty('margin-bottom', '2em', 'important');
        }
      }
    });
    await page.waitForTimeout(100);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `text-spacing overflow on ${route}`).toBeLessThanOrEqual(0);
  }
});

test('primary interactive controls meet 44px minimum touch target height at 360px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const now = Date.now();
  await page.route('**/api/v1/reservations/current', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverNow: now,
        reservation: {
          id: 'res-m17-touch',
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

  for (const route of ['/', '/produkty/mikolaj-crash', '/kasa', '/regulamin']) {
    await page.goto(route);
    await page.waitForTimeout(250);

    const tooSmall = await page.evaluate(() => {
      const selectors = [
        'button',
        'input[type="text"]',
        'input[type="email"]',
        'input[type="tel"]',
        'header a',
        'a.btn-press',
      ];
      const issues: Array<{ tag: string; text: string; height: number }> = [];
      for (const el of document.querySelectorAll(selectors.join(','))) {
        const htmlEl = el as HTMLElement;
        const rect = htmlEl.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const style = getComputedStyle(htmlEl);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        if (rect.height < 43.5) {
          issues.push({
            tag: htmlEl.tagName.toLowerCase(),
            text: (htmlEl.textContent ?? htmlEl.getAttribute('aria-label') ?? '')
              .trim()
              .slice(0, 40),
            height: Math.round(rect.height * 10) / 10,
          });
        }
      }
      return issues;
    });

    expect(tooSmall, `touch target issues on ${route}`).toEqual([]);
  }
});

test('all 12 templates enforce lang="pl", landmarks, single h1, skip link, and axe WCAG 2.1 AA', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });

  for (const route of ALL_TEMPLATES) {
    await page.goto(route);
    const structure = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      mainCount: document.querySelectorAll('main').length,
      headerCount: document.querySelectorAll('body > header').length,
      footerCount: document.querySelectorAll('body > footer').length,
      h1Count: document.querySelectorAll('h1').length,
      skipHref: document.querySelector('.skip-link')?.getAttribute('href') ?? null,
    }));

    expect(structure.lang, `lang on ${route}`).toBe('pl');
    expect(structure.mainCount, `main count on ${route}`).toBe(1);
    expect(structure.headerCount, `header count on ${route}`).toBe(1);
    expect(structure.footerCount, `footer count on ${route}`).toBe(1);
    expect(structure.h1Count, `h1 count on ${route}`).toBe(1);
    expect(structure.skipHref, `skip link on ${route}`).toBe('#main-content');

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')),
      `axe violations on ${route}`,
    ).toEqual([]);
  }
});
