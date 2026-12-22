import { describe, expect, it } from 'vitest';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import { findPhotoIndexByKey, resolveHeroMedia } from '../../src/lib/motion/product-stage';

describe('Product stage & hero media helpers (SPEC.md §2.12)', () => {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const samplePortrait = catalog.siteSettings.heroCoverPhoto;
  const sampleLandscape = {
    ...samplePortrait,
    key: 'landscape-poster',
    asset: { ...samplePortrait.asset, width: 2560, height: 1440 },
  };
  const sampleVideo = {
    key: 'drop-vid',
    mobileUrl: '/drop.mp4',
    sizeBytes: 4_933_566,
    durationSec: 10.03,
    hasAudio: true,
    poster: sampleLandscape,
    isDecorative: true,
  };

  it('falls back to siteSettings.heroCoverPhoto when drop has no presentation media', () => {
    const resolved = resolveHeroMedia(null, catalog.siteSettings);
    expect(resolved.photo).toBe(samplePortrait);
    expect(resolved.video).toBeNull();
    expect(resolved.isLandscape).toBe(false);
    expect(resolved.aspectRatio).toBe(4 / 5);
  });

  it('prefers drop.coverPhoto over siteSettings fallback', () => {
    const resolved = resolveHeroMedia(
      { coverPhoto: sampleLandscape, coverVideo: undefined },
      catalog.siteSettings,
    );
    expect(resolved.photo).toBe(sampleLandscape);
    expect(resolved.video).toBeNull();
    expect(resolved.isLandscape).toBe(true);
    expect(resolved.aspectRatio).toBe(16 / 9);
  });

  it('prefers drop.coverVideo and uses its poster as LCP photo', () => {
    const resolved = resolveHeroMedia(
      { coverPhoto: samplePortrait, coverVideo: sampleVideo },
      catalog.siteSettings,
    );
    expect(resolved.video).toBe(sampleVideo);
    expect(resolved.photo).toBe(sampleLandscape);
    expect(resolved.isLandscape).toBe(true);
    expect(resolved.aspectRatio).toBe(16 / 9);
  });

  it('finds photo indices by key safely', () => {
    const photos = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
    expect(findPhotoIndexByKey(photos, 'b')).toBe(1);
    expect(findPhotoIndexByKey(photos, 'missing')).toBe(-1);
    expect(findPhotoIndexByKey(photos, '')).toBe(-1);
  });
});
