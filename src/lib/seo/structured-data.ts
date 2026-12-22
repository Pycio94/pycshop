import type { CmsProduct } from '../cms/schemas';
import type { DropState } from '../domain/drop-state';

const PRIVATE_PATH_PREFIXES = ['/dev', '/admin', '/api', '/kasa', '/zamowienie', '/lista'];

/**
 * Resolves a relative path or absolute URL against the configured site origin.
 */
export function toAbsoluteUrl(siteUrl: string, pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  return new URL(pathOrUrl, siteUrl).toString();
}

/**
 * Serializes JSON-LD safely for inline `<script>` tags by escaping `<`.
 */
export function escapeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function mapDropStateToAvailability(state: DropState): string {
  switch (state) {
    case 'live':
      return 'https://schema.org/InStock';
    case 'upcoming':
      return 'https://schema.org/PreOrder';
    case 'paused':
    case 'sold_out':
    case 'closed':
    case 'none':
    default:
      return 'https://schema.org/OutOfStock';
  }
}

export function buildOrganizationJsonLd(siteUrl: string, brandName: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: brandName,
    url: toAbsoluteUrl(siteUrl, '/'),
    logo: toAbsoluteUrl(siteUrl, '/favicon-192x192.png'),
  };
}

export function buildWebSiteJsonLd(siteUrl: string, brandName: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: brandName,
    url: toAbsoluteUrl(siteUrl, '/'),
    inLanguage: 'pl-PL',
  };
}

export function buildBreadcrumbJsonLd(
  siteUrl: string,
  items: Array<{ name: string; path: string }>,
) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: toAbsoluteUrl(siteUrl, item.path),
    })),
  };
}

export function buildProductJsonLd(input: {
  siteUrl: string;
  product: CmsProduct;
  canonicalPath: string;
  dropState: DropState;
  imageUrls: string[];
}) {
  const { siteUrl, product, canonicalPath, dropState, imageUrls } = input;
  const pageUrl = toAbsoluteUrl(siteUrl, canonicalPath);
  const availability = mapDropStateToAvailability(dropState);
  const offerVariants = product.variants.filter((v) => v.isActive);
  const targetVariants = offerVariants.length > 0 ? offerVariants : product.variants;

  const offers = targetVariants.map((variant) => ({
    '@type': 'Offer',
    sku: variant.sku,
    name: variant.label,
    priceCurrency: 'PLN',
    price: (variant.priceMinor / 100).toFixed(2),
    availability,
    url: pageUrl,
  }));

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.title,
    description: product.seoDescription ?? product.shortStory,
    url: pageUrl,
    image: imageUrls.map((url) => toAbsoluteUrl(siteUrl, url)),
    sku: targetVariants[0]?.sku,
    offers: offers.length === 1 ? offers[0] : offers,
  };
}

/**
 * Generates sitemap.xml containing only unique, sorted public routes.
 */
export function buildSitemapXml(siteUrl: string, paths: string[]): string {
  const publicPaths = Array.from(
    new Set(
      paths
        .map((p) => (p.startsWith('/') ? p : `/${p}`))
        .filter(
          (p) =>
            !PRIVATE_PATH_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`)),
        ),
    ),
  ).sort();

  const urls = publicPaths
    .map((path) => `  <url><loc>${escapeXml(toAbsoluteUrl(siteUrl, path))}</loc></url>`)
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    '</urlset>',
  ].join('\n');
}

/**
 * Generates robots.txt: blocks all crawling on staging/preview; allows public routes on production.
 */
export function buildRobotsTxt(options: { isProduction: boolean; siteUrl: string }): string {
  if (!options.isProduction) {
    return ['User-agent: *', 'Disallow: /', ''].join('\n');
  }

  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin/',
    'Disallow: /api/',
    'Disallow: /kasa',
    'Disallow: /zamowienie/',
    'Disallow: /lista/',
    'Disallow: /dev/',
    '',
    `Sitemap: ${toAbsoluteUrl(options.siteUrl, '/sitemap.xml')}`,
    '',
  ].join('\n');
}
