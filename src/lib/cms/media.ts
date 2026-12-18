import { createImageUrlBuilder } from '@sanity/image-url';
import type { MediaPhoto } from './schemas';

export const RESPONSIVE_WIDTHS = [320, 640, 960, 1280, 1600, 2000] as const;

export interface SanityImageConfig {
  projectId: string;
  dataset: string;
}

function isLocalFixtureUrl(url: string): boolean {
  return url.startsWith('/');
}

function toSanityImageSource(photo: MediaPhoto) {
  return {
    _type: 'image',
    asset: {
      _ref: photo.asset._id,
      _type: 'reference',
    },
    ...(photo.hotspot ? { hotspot: photo.hotspot } : {}),
    ...(photo.crop ? { crop: photo.crop } : {}),
  };
}

/**
 * Builds a single Sanity CDN URL (auto=format, q=75, hotspot/crop) or returns local fixture URL.
 */
export function buildImageUrl(
  photo: MediaPhoto,
  options: { width: number; height?: number; quality?: number },
  sanity?: SanityImageConfig,
): string {
  if (isLocalFixtureUrl(photo.asset.url) || !sanity?.projectId) {
    return photo.asset.url;
  }

  const builder = createImageUrlBuilder({
    projectId: sanity.projectId,
    dataset: sanity.dataset,
  });

  let chain = builder
    .image(toSanityImageSource(photo))
    .width(options.width)
    .auto('format')
    .quality(options.quality ?? 75);

  if (options.height) {
    chain = chain.height(options.height).fit('crop');
  }

  return chain.url();
}

/**
 * Builds responsive srcset entries (`320w`..`2000w`) for `<MediaImage>`.
 */
export function buildImageSrcSet(
  photo: MediaPhoto,
  sanity?: SanityImageConfig,
  aspectRatio?: number,
): string {
  if (isLocalFixtureUrl(photo.asset.url) || !sanity?.projectId) {
    return `${photo.asset.url} ${photo.asset.width}w`;
  }

  return RESPONSIVE_WIDTHS.filter((w) => w <= photo.asset.width)
    .map((width) => {
      const height = aspectRatio ? Math.round(width / aspectRatio) : undefined;
      const url = buildImageUrl(photo, { width, height }, sanity);
      return `${url} ${width}w`;
    })
    .join(', ');
}

/**
 * Builds a 1200x630 Open Graph / Twitter crop URL respecting CMS hotspot/crop.
 */
export function buildOgImageUrl(photo: MediaPhoto, sanity?: SanityImageConfig): string {
  return buildImageUrl(photo, { width: 1200, height: 630, quality: 80 }, sanity);
}
