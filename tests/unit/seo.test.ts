import { describe, expect, it } from 'vitest';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import {
  buildBreadcrumbJsonLd,
  buildOrganizationJsonLd,
  buildProductJsonLd,
  buildRobotsTxt,
  buildSitemapXml,
  buildWebSiteJsonLd,
  escapeJsonLd,
  toAbsoluteUrl,
} from '../../src/lib/seo/structured-data';

const SITE = 'https://pycshop.example';

describe('SEO & structured data helpers', () => {
  it('resolves relative paths and leaves absolute URLs unchanged', () => {
    expect(toAbsoluteUrl(SITE, '/archiwum')).toBe('https://pycshop.example/archiwum');
    expect(toAbsoluteUrl(SITE, 'https://cdn.sanity.io/a.jpg')).toBe('https://cdn.sanity.io/a.jpg');
  });

  it('escapes < inside JSON-LD to prevent script tag breakout', () => {
    const serialized = escapeJsonLd({ name: '</script><script>alert(1)</script>' });
    expect(serialized).not.toContain('</script>');
    expect(serialized).toContain('\\u003c/script>');
  });

  it('builds Organization, WebSite, and BreadcrumbList JSON-LD', () => {
    expect(buildOrganizationJsonLd(SITE, 'pycshop')).toMatchObject({
      '@type': 'Organization',
      name: 'pycshop',
      url: 'https://pycshop.example/',
    });
    expect(buildWebSiteJsonLd(SITE, 'pycshop')).toMatchObject({
      '@type': 'WebSite',
      inLanguage: 'pl-PL',
    });
    const crumbs = buildBreadcrumbJsonLd(SITE, [
      { name: 'Start', path: '/' },
      { name: 'Archiwum', path: '/archiwum' },
    ]);
    expect(crumbs.itemListElement).toHaveLength(2);
    expect(crumbs.itemListElement[1].position).toBe(2);
  });

  it('maps drop states to schema.org Offer availability', () => {
    const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
    const product = catalog.products[0];

    const liveLd = buildProductJsonLd({
      siteUrl: SITE,
      product,
      canonicalPath: `/produkty/${product.slug}`,
      dropState: 'live',
      imageUrls: ['/images/demo/mikolaj.svg'],
    });
    expect(Array.isArray(liveLd.offers)).toBe(true);
    expect((liveLd.offers as Array<{ availability: string }>)[0].availability).toBe(
      'https://schema.org/InStock',
    );

    const upcomingLd = buildProductJsonLd({
      siteUrl: SITE,
      product,
      canonicalPath: `/produkty/${product.slug}`,
      dropState: 'upcoming',
      imageUrls: ['/images/demo/mikolaj.svg'],
    });
    expect((upcomingLd.offers as Array<{ availability: string }>)[0].availability).toBe(
      'https://schema.org/PreOrder',
    );

    const closedLd = buildProductJsonLd({
      siteUrl: SITE,
      product,
      canonicalPath: `/archiwum/${product.slug}`,
      dropState: 'closed',
      imageUrls: ['/images/demo/mikolaj.svg'],
    });
    expect((closedLd.offers as Array<{ availability: string }>)[0].availability).toBe(
      'https://schema.org/OutOfStock',
    );
  });

  it('filters private routes out of sitemap.xml and deduplicates public URLs', () => {
    const xml = buildSitemapXml(SITE, [
      '/',
      '/',
      '/archiwum',
      '/produkty/mikolaj-crash',
      '/dev/components',
      '/admin/orders',
      '/api/health',
      '/kasa',
      '/zamowienie/abc',
      '/lista/potwierdz',
    ]);

    expect(xml).toContain('<loc>https://pycshop.example/</loc>');
    expect(xml).toContain('<loc>https://pycshop.example/archiwum</loc>');
    expect(xml).toContain('<loc>https://pycshop.example/produkty/mikolaj-crash</loc>');
    expect(xml).not.toContain('/dev');
    expect(xml).not.toContain('/admin');
    expect(xml).not.toContain('/api');
    expect(xml).not.toContain('/kasa');
    expect(xml).not.toContain('/zamowienie');
    expect(xml).not.toContain('/lista');
    expect(xml.match(/https:\/\/pycshop\.example\/<\/loc>/g)).toHaveLength(1);
  });

  it('generates disallow-all robots.txt on staging and public robots.txt on production', () => {
    expect(buildRobotsTxt({ isProduction: false, siteUrl: SITE })).toContain('Disallow: /');
    const prod = buildRobotsTxt({ isProduction: true, siteUrl: SITE });
    expect(prod).toContain('Allow: /');
    expect(prod).toContain('Disallow: /admin/');
    expect(prod).toContain('Disallow: /api/');
    expect(prod).toContain('Sitemap: https://pycshop.example/sitemap.xml');
  });
});
