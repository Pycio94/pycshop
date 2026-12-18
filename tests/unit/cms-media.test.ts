import { describe, expect, it } from 'vitest';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { buildImageSrcSet, buildImageUrl, buildOgImageUrl } from '../../src/lib/cms/media';
import { toStaticDisplayCatalog } from '../../src/lib/cms/queries';
import { type MediaPhoto, parseCmsCatalog } from '../../src/lib/cms/schemas';

const sanityPhoto: MediaPhoto = {
  key: 'sanity-1',
  asset: {
    _id: 'image-abc123def456-2400x3000-jpg',
    url: 'https://cdn.sanity.io/images/proj123/production/abc123def456-2400x3000.jpg',
    width: 2400,
    height: 3000,
    lqip: 'data:image/jpeg;base64,test',
    dominantColor: '#eceff7',
  },
  hotspot: { x: 0.5, y: 0.4, width: 0.6, height: 0.6 },
  crop: { top: 0.05, bottom: 0.05, left: 0.05, right: 0.05 },
  alt: 'Test relief',
  isDecorative: false,
};

describe('CMS media URL builder & static display catalog', () => {
  it('builds Sanity CDN responsive srcset with auto=format, q=75, and crop/hotspot', () => {
    const cfg = { projectId: 'proj123', dataset: 'production' };
    const url = buildImageUrl(sanityPhoto, { width: 960 }, cfg);
    expect(url).toContain('cdn.sanity.io/images/proj123/production/');
    expect(url).toContain('auto=format');
    expect(url).toContain('q=75');
    expect(url).toContain('rect=');

    const srcset = buildImageSrcSet(sanityPhoto, cfg);
    expect(srcset).toContain('320w');
    expect(srcset).toContain('2000w');

    const og = buildOgImageUrl(sanityPhoto, cfg);
    expect(og).toContain('w=1200');
    expect(og).toContain('h=630');
    expect(og).toContain('fit=crop');
  });

  it('keeps local fixture URLs self-contained when no Sanity project is configured', () => {
    const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
    const localUrl = buildImageUrl(catalog.products[0].photos[0], { width: 640 });
    expect(localUrl).toBe('/images/demo/mikolaj.svg');
  });

  it('builds static display catalog with all 8 active Appendix C variants', () => {
    const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
    const display = toStaticDisplayCatalog(catalog);

    expect(display.source).toBe('fixtures');
    expect(display.siteHeadline).toBe(catalog.siteSettings.heroHeadline);
    expect(display.drop?.slug).toBe('drop-01-swiateczny-crash');
    expect(Object.keys(display.variants)).toHaveLength(8);
    expect(display.variants['prod-mikolaj-crash:std-mag'].priceMinor).toBe(4900);
    expect(display.variants['prod-dynia-crash:std-mag']).toBeUndefined();
  });
});
