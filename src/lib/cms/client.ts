import { APPENDIX_C_RAW_CATALOG } from './fixtures.ts';
import { type CmsCatalog, parseCmsCatalog } from './schemas.ts';
import type { SanityImageConfig } from './media.ts';

const SANITY_API_VERSION = '2025-01-01';

export interface SanityBuildEnv {
  projectId?: string;
  dataset?: string;
  readToken?: string;
  includeDrafts?: boolean;
}

const CATALOG_GROQ_QUERY = `{
  "siteSettings": *[_type == "siteSettings"][0]{
    brandName,
    heroEyebrow,
    heroHeadline,
    heroLead,
    seoDefaultTitle,
    seoDefaultDescription,
    "heroCoverPhoto": heroCoverPhoto{
      "key": coalesce(_key, "hero-cover"),
      alt,
      caption,
      "isDecorative": coalesce(isDecorative, false),
      hotspot,
      crop,
      "asset": asset->{
        _id,
        url,
        "width": metadata.dimensions.width,
        "height": metadata.dimensions.height,
        "lqip": metadata.lqip,
        "dominantColor": metadata.palette.dominant.background
      }
    }
  },
  "drops": *[_type == "drop"] | order(number desc){
    "id": _id,
    number,
    title,
    "slug": slug.current,
    opensAt,
    closesAt,
    announceAt,
    maxItemsPerOrder,
    holdMinutes,
    "isArchived": coalesce(isArchived, false),
    "coverPhoto": select(
      defined(coverPhoto.asset) => coverPhoto{
        "key": coalesce(_key, "drop-cover"),
        alt,
        caption,
        "isDecorative": coalesce(isDecorative, false),
        hotspot,
        crop,
        "asset": asset->{
          _id,
          url,
          "width": metadata.dimensions.width,
          "height": metadata.dimensions.height,
          "lqip": metadata.lqip,
          "dominantColor": metadata.palette.dominant.background
        }
      },
      null
    ),
    "coverVideo": select(
      defined(coverVideo.fileMobile.asset) && defined(coverVideo.poster.asset) => coverVideo{
        "key": coalesce(_key, "drop-video"),
        "mobileUrl": fileMobile.asset->url,
        "desktopUrl": fileDesktop.asset->url,
        "sizeBytes": fileMobile.asset->size,
        durationSec,
        "hasAudio": coalesce(hasAudio, false),
        "isDecorative": coalesce(isDecorative, true),
        textAlternative,
        "poster": poster{
          "key": coalesce(_key, "drop-video-poster"),
          alt,
          caption,
          "isDecorative": coalesce(isDecorative, false),
          hotspot,
          crop,
          "asset": asset->{
            _id,
            url,
            "width": metadata.dimensions.width,
            "height": metadata.dimensions.height,
            "lqip": metadata.lqip,
            "dominantColor": metadata.palette.dominant.background
          }
        }
      },
      null
    )
  },
  "products": *[_type == "product"] | order(position asc){
    "id": _id,
    "dropId": drop._ref,
    title,
    "slug": slug.current,
    position,
    shortStory,
    "specs": coalesce(specs[]{label, value}, []),
    "photos": photos[]{
      "key": _key,
      alt,
      caption,
      "isDecorative": coalesce(isDecorative, false),
      hotspot,
      crop,
      "asset": asset->{
        _id,
        url,
        "width": metadata.dimensions.width,
        "height": metadata.dimensions.height,
        "lqip": metadata.lqip,
        "dominantColor": metadata.palette.dominant.background
      }
    },
    "videos": coalesce(videos[]{
      "key": _key,
      "mobileUrl": fileMobile.asset->url,
      "desktopUrl": fileDesktop.asset->url,
      "sizeBytes": fileMobile.asset->size,
      durationSec,
      "hasAudio": coalesce(hasAudio, false),
      "isDecorative": coalesce(isDecorative, true),
      textAlternative,
      "poster": poster{
        "key": coalesce(_key, "poster"),
        alt,
        caption,
        "isDecorative": coalesce(isDecorative, false),
        hotspot,
        crop,
        "asset": asset->{
          _id,
          url,
          "width": metadata.dimensions.width,
          "height": metadata.dimensions.height,
          "lqip": metadata.lqip,
          "dominantColor": metadata.palette.dominant.background
        }
      }
    }, []),
    "variants": variants[]{
      "key": _key,
      sku,
      label,
      pricePln,
      editionSize,
      maxPerOrder,
      parcelSize,
      weightG,
      linkedPhotoKey,
      "isActive": coalesce(isActive, true)
    },
    seoTitle,
    seoDescription
  },
  "projects": *[_type == "project"] | order(year desc){
    "id": _id,
    title,
    "slug": slug.current,
    year,
    summary,
    "photos": photos[]{
      "key": _key,
      alt,
      caption,
      "isDecorative": coalesce(isDecorative, false),
      hotspot,
      crop,
      "asset": asset->{
        _id,
        url,
        "width": metadata.dimensions.width,
        "height": metadata.dimensions.height,
        "lqip": metadata.lqip,
        "dominantColor": metadata.palette.dominant.background
      }
    }
  },
  "pages": *[_type == "page"]{
    "id": _id,
    title,
    "slug": slug.current,
    "body": coalesce(body, []),
    seoDescription
  }
}`;

export function resolveSanityBuildEnv(mode?: string): SanityBuildEnv {
  const projectId = process.env.SANITY_PROJECT_ID?.trim() || undefined;
  const dataset = process.env.SANITY_DATASET?.trim() || 'production';
  const readToken = process.env.SANITY_READ_TOKEN?.trim() || undefined;
  const resolvedMode =
    mode ??
    (typeof import.meta !== 'undefined' ? import.meta.env?.MODE : undefined) ??
    'development';
  const includeDrafts = resolvedMode !== 'production' && Boolean(readToken);

  return {
    projectId,
    dataset,
    readToken,
    includeDrafts,
  };
}

export function getSanityImageConfig(): SanityImageConfig | undefined {
  const cfg = resolveSanityBuildEnv();
  if (!cfg.projectId || !cfg.dataset) return undefined;
  return { projectId: cfg.projectId, dataset: cfg.dataset };
}

/**
 * Build-time CMS loader. Fetches from Sanity when SANITY_PROJECT_ID is configured;
 * otherwise validates and returns Appendix C demo fixtures so local/CI builds stay self-contained.
 */
export async function fetchCmsCatalog(envOverride?: SanityBuildEnv): Promise<CmsCatalog> {
  const cfg = envOverride ?? resolveSanityBuildEnv();

  if (!cfg.projectId) {
    return parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  }

  const dataset = cfg.dataset ?? 'production';
  const perspective = cfg.includeDrafts && cfg.readToken ? 'previewDrafts' : 'published';
  const host = cfg.includeDrafts ? 'api.sanity.io' : 'apicdn.sanity.io';

  const url = new URL(
    `https://${cfg.projectId}.${host}/v${SANITY_API_VERSION}/data/query/${dataset}`,
  );
  url.searchParams.set('query', CATALOG_GROQ_QUERY);
  url.searchParams.set('perspective', perspective);

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (cfg.readToken) {
    headers.Authorization = `Bearer ${cfg.readToken}`;
  }

  const response = await fetch(url, { headers });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Sanity GROQ request failed (${response.status}): ${body.slice(0, 300)}`);
  }

  const payload = (await response.json()) as { result?: unknown };
  return parseCmsCatalog(payload.result);
}
