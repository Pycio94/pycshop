import { fetchCmsCatalog, getSanityImageConfig } from './client';
import { buildImageUrl } from './media';
import type { CmsCatalog, CmsDrop, CmsProduct, CmsProject, CmsSiteSettings } from './schemas';

let buildCatalogCache: Promise<CmsCatalog> | null = null;

/**
 * Returns the Zod-validated CMS catalog for the current build, memoized across static pages.
 */
export function getCmsCatalog(): Promise<CmsCatalog> {
  if (!buildCatalogCache) {
    buildCatalogCache = fetchCmsCatalog();
  }
  return buildCatalogCache;
}

export async function getSiteSettings(): Promise<CmsSiteSettings> {
  const catalog = await getCmsCatalog();
  return catalog.siteSettings;
}

export async function getCurrentDrop(): Promise<CmsDrop | null> {
  const catalog = await getCmsCatalog();
  return catalog.drops.find((d) => !d.isArchived) ?? catalog.drops[0] ?? null;
}

export async function getDropProducts(dropId: string): Promise<CmsProduct[]> {
  const catalog = await getCmsCatalog();
  return catalog.products
    .filter((p) => p.dropId === dropId)
    .sort((a, b) => a.position - b.position);
}

export async function getProductBySlug(slug: string): Promise<CmsProduct | null> {
  const catalog = await getCmsCatalog();
  return catalog.products.find((p) => p.slug === slug) ?? null;
}

export async function getArchiveData(): Promise<{
  endedDrops: CmsDrop[];
  endedProducts: CmsProduct[];
  projects: CmsProject[];
}> {
  const catalog = await getCmsCatalog();
  const endedDrops = catalog.drops.filter((d) => d.isArchived);
  const endedIds = new Set(endedDrops.map((d) => d.id));
  const endedProducts = catalog.products.filter((p) => endedIds.has(p.dropId));
  return {
    endedDrops,
    endedProducts,
    projects: catalog.projects,
  };
}

export interface StaticDisplayCatalog {
  generatedAt: string;
  drop: {
    id: string;
    slug: string;
    title: string;
    opensAt: string;
    closesAt: string | null;
    maxItemsPerOrder: number;
  } | null;
  variants: Record<
    string,
    {
      id: string;
      sku: string;
      productId: string;
      productSlug: string;
      productTitle: string;
      label: string;
      priceMinor: number;
      maxPerOrder: number;
      thumbUrl: string;
      thumbAlt: string;
    }
  >;
}

/**
 * Generates display-only catalog JSON for the client cart drawer (never trusted by server).
 */
export function toStaticDisplayCatalog(catalog: CmsCatalog): StaticDisplayCatalog {
  const activeDrop = catalog.drops.find((d) => !d.isArchived) ?? null;
  const sanityCfg = getSanityImageConfig();
  const variants: StaticDisplayCatalog['variants'] = {};

  const targetProducts = activeDrop
    ? catalog.products.filter((p) => p.dropId === activeDrop.id)
    : [];

  for (const product of targetProducts) {
    for (const variant of product.variants) {
      if (!variant.isActive) continue;
      const photo =
        product.photos.find((p) => p.key === variant.linkedPhotoKey) ?? product.photos[0];
      variants[variant.id] = {
        id: variant.id,
        sku: variant.sku,
        productId: product.id,
        productSlug: product.slug,
        productTitle: product.title,
        label: variant.label,
        priceMinor: variant.priceMinor,
        maxPerOrder: variant.maxPerOrder,
        thumbUrl: buildImageUrl(photo, { width: 320 }, sanityCfg),
        thumbAlt: photo.alt,
      };
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    drop: activeDrop
      ? {
          id: activeDrop.id,
          slug: activeDrop.slug,
          title: activeDrop.title,
          opensAt: activeDrop.opensAt,
          closesAt: activeDrop.closesAt,
          maxItemsPerOrder: activeDrop.maxItemsPerOrder,
        }
      : null,
    variants,
  };
}
