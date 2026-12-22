import { describe, expect, it } from 'vitest';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { CmsValidationError, parseCmsCatalog } from '../../src/lib/cms/schemas';

function cloneCatalog() {
  return structuredClone(APPENDIX_C_RAW_CATALOG) as unknown as {
    siteSettings: Record<string, unknown>;
    drops: Array<Record<string, unknown>>;
    products: Array<
      Record<string, unknown> & {
        photos: Array<Record<string, unknown>>;
        videos: Array<Record<string, unknown>>;
        variants: Array<Record<string, unknown>>;
      }
    >;
    projects: Array<Record<string, unknown>>;
    pages: Array<Record<string, unknown>>;
  };
}

describe('CMS Zod schema validation', () => {
  it('parses Appendix C demo catalog and computes integer priceMinor & immutable variant IDs', () => {
    const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
    expect(catalog.drops).toHaveLength(2);
    expect(catalog.products).toHaveLength(6);
    expect(catalog.projects).toHaveLength(3);

    const mikolaj = catalog.products.find((p) => p.slug === 'mikolaj-crash');
    expect(mikolaj?.variants[0].id).toBe('prod-mikolaj-crash:std-mag');
    expect(mikolaj?.variants[0].priceMinor).toBe(4900);
  });

  it('rejects non-decorative photo with missing alt text', () => {
    const raw = cloneCatalog();
    raw.products[0].photos[0].alt = '   ';
    expect(() => parseCmsCatalog(raw)).toThrow(CmsValidationError);
    expect(() => parseCmsCatalog(raw)).toThrow(/Alt text is required/);
  });

  it('allows empty alt text when photo.isDecorative is true', () => {
    const raw = cloneCatalog();
    raw.products[0].photos[1].alt = '';
    raw.products[0].photos[1].isDecorative = true;
    const parsed = parseCmsCatalog(raw);
    expect(parsed.products[0].photos[1].isDecorative).toBe(true);
  });

  it('rejects images smaller than 2000 px on long edge', () => {
    const raw = cloneCatalog();
    (raw.products[0].photos[0].asset as Record<string, unknown>).width = 1600;
    (raw.products[0].photos[0].asset as Record<string, unknown>).height = 1999;
    expect(() => parseCmsCatalog(raw)).toThrow(/2000 px/);
  });

  it('rejects prices with sub-grosz precision and rounds IEEE-754 floats cleanly', () => {
    const raw = cloneCatalog();
    raw.products[0].variants[0].pricePln = 19.999;
    expect(() => parseCmsCatalog(raw)).toThrow(/multiple of 0\.01/);

    const floatSafe = cloneCatalog();
    floatSafe.products[0].variants[0].pricePln = 19.99;
    const parsed = parseCmsCatalog(floatSafe);
    expect(parsed.products[0].variants[0].priceMinor).toBe(1999);
  });

  it('rejects duplicate SKUs across products', () => {
    const raw = cloneCatalog();
    raw.products[1].variants[0].sku = 'D01-MIKOLAJ-STD-MAG';
    expect(() => parseCmsCatalog(raw)).toThrow(/Duplicate SKU/);
  });

  it('rejects overlapping non-archived drops', () => {
    const raw = cloneCatalog();
    raw.drops[1].isArchived = false;
    raw.drops[1].opensAt = '2026-12-21T10:00:00Z';
    raw.drops[1].closesAt = '2026-12-23T10:00:00Z';
    expect(() => parseCmsCatalog(raw)).toThrow(/overlaps/);
  });

  it('accepts <= 10.03 s / 4.71 MB videos and rejects videos exceeding 6 MB or 11 seconds', () => {
    const valid = cloneCatalog();
    valid.products[0].videos = [
      {
        key: 'v-drop',
        mobileUrl: '/drop.mp4',
        sizeBytes: 4_933_566,
        durationSec: 10.03,
        poster: valid.products[0].photos[0],
        isDecorative: true,
      },
    ];
    expect(() => parseCmsCatalog(valid)).not.toThrow();

    const oversized = cloneCatalog();
    oversized.products[0].videos = [
      {
        key: 'v1',
        mobileUrl: '/demo.mp4',
        sizeBytes: 6 * 1024 * 1024 + 1,
        durationSec: 12,
        poster: oversized.products[0].photos[0],
        isDecorative: true,
      },
    ];
    expect(() => parseCmsCatalog(oversized)).toThrow(CmsValidationError);
  });

  it('parses optional drop coverPhoto and coverVideo and normalizes nulls to undefined', () => {
    const withMedia = cloneCatalog();
    withMedia.drops[0].coverPhoto = withMedia.products[0].photos[0];
    withMedia.drops[0].coverVideo = {
      key: 'drop-video',
      mobileUrl: '/drop.mp4',
      sizeBytes: 4_933_566,
      durationSec: 10.03,
      hasAudio: true,
      poster: withMedia.products[0].photos[0],
      isDecorative: true,
    };
    const parsedWithMedia = parseCmsCatalog(withMedia);
    expect(parsedWithMedia.drops[0].coverPhoto?.key).toBeTruthy();
    expect(parsedWithMedia.drops[0].coverVideo?.durationSec).toBe(10.03);
    expect(parsedWithMedia.drops[0].coverVideo?.hasAudio).toBe(true);

    const withoutAudioFlag = cloneCatalog();
    withoutAudioFlag.drops[0].coverVideo = {
      key: 'drop-video-muted',
      mobileUrl: '/drop.mp4',
      sizeBytes: 4_933_566,
      durationSec: 10.03,
      poster: withoutAudioFlag.products[0].photos[0],
      isDecorative: true,
    };
    expect(parseCmsCatalog(withoutAudioFlag).drops[0].coverVideo?.hasAudio).toBe(false);

    const withNulls = cloneCatalog();
    withNulls.drops[0].coverPhoto = null;
    withNulls.drops[0].coverVideo = null;
    const parsedNulls = parseCmsCatalog(withNulls);
    expect(parsedNulls.drops[0].coverPhoto).toBeUndefined();
    expect(parsedNulls.drops[0].coverVideo).toBeUndefined();
  });

  it('normalizes Sanity GROQ null optional fields to undefined', () => {
    const raw = cloneCatalog();
    const heroPhoto = raw.siteSettings.heroCoverPhoto as Record<string, unknown> & {
      asset: Record<string, unknown>;
    };
    heroPhoto.caption = null;
    heroPhoto.crop = null;
    heroPhoto.hotspot = null;
    heroPhoto.asset.lqip = null;
    heroPhoto.asset.dominantColor = null;

    raw.drops[0].closesAt = null;
    raw.drops[0].announceAt = null;

    raw.products[0].variants[0].linkedPhotoKey = null;
    raw.products[0].seoTitle = null;
    raw.products[0].seoDescription = null;

    const parsed = parseCmsCatalog(raw);
    expect(parsed.siteSettings.heroCoverPhoto.caption).toBeUndefined();
    expect(parsed.siteSettings.heroCoverPhoto.crop).toBeUndefined();
    expect(parsed.siteSettings.heroCoverPhoto.hotspot).toBeUndefined();
    expect(parsed.siteSettings.heroCoverPhoto.asset.lqip).toBeUndefined();
    expect(parsed.siteSettings.heroCoverPhoto.asset.dominantColor).toBeUndefined();
    expect(parsed.drops[0].closesAt).toBeNull();
    expect(parsed.products[0].variants[0].linkedPhotoKey).toBeUndefined();
    expect(parsed.products[0].seoTitle).toBeUndefined();
    expect(parsed.products[0].seoDescription).toBeUndefined();
  });
});
