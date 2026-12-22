import { z } from 'zod';

export const MAX_VIDEO_BYTES = 6 * 1024 * 1024;
export const MAX_VIDEO_DURATION_SEC = 11;
export const MIN_PHOTO_LONG_EDGE_PX = 2000;

const optionalFromNullish = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === null ? undefined : value), schema.optional());

const optionalTrimmedFromNullish = () =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined),
    z.string().optional(),
  );

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const skuPattern = /^[A-Z0-9-]+$/;

const SanityHotspotSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  height: z.number().min(0).max(1),
  width: z.number().min(0).max(1),
});

const SanityCropSchema = z.object({
  top: z.number().min(0).max(1),
  bottom: z.number().min(0).max(1),
  left: z.number().min(0).max(1),
  right: z.number().min(0).max(1),
});

export const MediaPhotoSchema = z
  .object({
    key: z.string().min(1),
    asset: z.object({
      _id: z.string().min(1),
      url: z.string().min(1),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      lqip: optionalFromNullish(z.string()),
      dominantColor: optionalFromNullish(z.string()),
    }),
    hotspot: optionalFromNullish(SanityHotspotSchema),
    crop: optionalFromNullish(SanityCropSchema),
    alt: z.preprocess(
      (value) => (typeof value === 'string' ? value.trim() : value === null ? '' : value),
      z.string().default(''),
    ),
    caption: optionalTrimmedFromNullish(),
    isDecorative: z.boolean().default(false),
  })
  .superRefine((photo, ctx) => {
    const longEdge = Math.max(photo.asset.width, photo.asset.height);
    if (longEdge < MIN_PHOTO_LONG_EDGE_PX) {
      ctx.addIssue({
        code: 'custom',
        path: ['asset', 'width'],
        message: `Photo long edge must be >= ${MIN_PHOTO_LONG_EDGE_PX} px (got ${longEdge} px).`,
      });
    }
    if (!photo.isDecorative && photo.alt.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['alt'],
        message: 'Alt text is required unless photo.isDecorative is true.',
      });
    }
  });

export const MediaVideoSchema = z
  .object({
    key: z.string().min(1),
    mobileUrl: z.string().min(1),
    desktopUrl: optionalFromNullish(z.string().min(1)),
    sizeBytes: z.number().int().positive().max(MAX_VIDEO_BYTES),
    durationSec: z.number().positive().max(MAX_VIDEO_DURATION_SEC),
    hasAudio: z.boolean().default(false),
    poster: MediaPhotoSchema,
    isDecorative: z.boolean().default(true),
    textAlternative: optionalTrimmedFromNullish(),
  })
  .superRefine((video, ctx) => {
    if (!video.isDecorative && (!video.textAlternative || video.textAlternative.length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['textAlternative'],
        message: 'Informative videos require a Polish textAlternative.',
      });
    }
  });

export const VariantInputSchema = z.object({
  key: z.string().min(1),
  sku: z.string().trim().regex(skuPattern, 'SKU must use uppercase letters, digits, or dashes.'),
  label: z.string().trim().min(1).max(80),
  pricePln: z
    .number()
    .positive()
    .refine(
      (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
      'Price must be a multiple of 0.01 PLN.',
    ),
  editionSize: z.number().int().min(0),
  maxPerOrder: z.number().int().min(1).default(1),
  parcelSize: z.enum(['XS', 'A', 'B', 'C']).default('A'),
  weightG: z.number().int().positive(),
  linkedPhotoKey: optionalFromNullish(z.string().min(1)),
  isActive: z.boolean().default(true),
});

export const VariantSchema = VariantInputSchema.transform((variant) => ({
  ...variant,
  priceMinor: Math.round(variant.pricePln * 100),
}));

export const DropSchema = z
  .object({
    id: z.string().min(1),
    number: z.number().int().min(0),
    title: z.string().trim().min(3).max(80),
    slug: z.string().trim().regex(slugPattern),
    opensAt: z.iso.datetime({ offset: true }),
    closesAt: z.iso.datetime({ offset: true }).nullable().default(null),
    announceAt: z.iso.datetime({ offset: true }).nullable().default(null),
    maxItemsPerOrder: z.number().int().min(1).default(3),
    holdMinutes: z.number().int().min(3).max(30).default(10),
    isArchived: z.boolean().default(false),
    coverPhoto: optionalFromNullish(MediaPhotoSchema),
    coverVideo: optionalFromNullish(MediaVideoSchema),
  })
  .superRefine((drop, ctx) => {
    if (drop.closesAt && Date.parse(drop.closesAt) <= Date.parse(drop.opensAt)) {
      ctx.addIssue({
        code: 'custom',
        path: ['closesAt'],
        message: 'closesAt must be strictly later than opensAt.',
      });
    }
  });

export const ProductSchema = z.object({
  id: z.string().min(1),
  dropId: z.string().min(1),
  title: z.string().trim().min(2).max(80),
  slug: z.string().trim().regex(slugPattern),
  position: z.number().int().min(1),
  shortStory: z.string().trim().min(1).max(600),
  specs: z
    .array(
      z.object({
        label: z.string().trim().min(1),
        value: z.string().trim().min(1),
      }),
    )
    .default([]),
  photos: z.array(MediaPhotoSchema).min(1),
  videos: z.array(MediaVideoSchema).default([]),
  variants: z.array(VariantSchema).min(1),
  seoTitle: optionalFromNullish(z.string().trim().max(70)),
  seoDescription: optionalFromNullish(z.string().trim().max(160)),
});

export const ProjectSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(2).max(90),
  slug: z.string().trim().regex(slugPattern),
  year: z.number().int().min(2020).max(2035),
  summary: z.string().trim().min(1).max(400),
  photos: z.array(MediaPhotoSchema).min(1),
});

export const PageSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(2).max(80),
  slug: z.string().trim().regex(slugPattern),
  body: z.array(z.string().trim().min(1)).min(1),
  seoDescription: optionalFromNullish(z.string().trim().max(160)),
});

export const SiteSettingsSchema = z.object({
  brandName: z.string().trim().min(2).max(40),
  heroEyebrow: z.string().trim().min(1).max(60),
  heroHeadline: z.string().trim().min(1).max(120),
  heroLead: z.string().trim().min(1).max(280),
  heroCoverPhoto: MediaPhotoSchema,
  seoDefaultTitle: z.string().trim().min(1).max(70),
  seoDefaultDescription: z.string().trim().min(1).max(160),
});

export const CmsCatalogSchema = z
  .object({
    siteSettings: SiteSettingsSchema,
    drops: z.array(DropSchema),
    products: z.array(ProductSchema),
    projects: z.array(ProjectSchema),
    pages: z.array(PageSchema).default([]),
  })
  .superRefine((catalog, ctx) => {
    const dropIds = new Set(catalog.drops.map((d) => d.id));
    const skus = new Set<string>();

    for (const [pIdx, product] of catalog.products.entries()) {
      if (!dropIds.has(product.dropId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['products', pIdx, 'dropId'],
          message: `Product "${product.slug}" references unknown dropId "${product.dropId}".`,
        });
      }
      const photoKeys = new Set(product.photos.map((p) => p.key));
      for (const [vIdx, variant] of product.variants.entries()) {
        if (skus.has(variant.sku)) {
          ctx.addIssue({
            code: 'custom',
            path: ['products', pIdx, 'variants', vIdx, 'sku'],
            message: `Duplicate SKU "${variant.sku}" found in catalog.`,
          });
        }
        skus.add(variant.sku);

        if (variant.linkedPhotoKey && !photoKeys.has(variant.linkedPhotoKey)) {
          ctx.addIssue({
            code: 'custom',
            path: ['products', pIdx, 'variants', vIdx, 'linkedPhotoKey'],
            message: `linkedPhotoKey "${variant.linkedPhotoKey}" does not match any photo key on "${product.slug}".`,
          });
        }
      }
    }

    // Active/upcoming drops must not overlap in time (SPEC.md §3.5)
    const activeDrops = catalog.drops
      .filter((d) => !d.isArchived)
      .sort((a, b) => Date.parse(a.opensAt) - Date.parse(b.opensAt));

    for (let i = 0; i < activeDrops.length - 1; i++) {
      const current = activeDrops[i];
      const next = activeDrops[i + 1];
      const currentClose = current.closesAt ? Date.parse(current.closesAt) : Infinity;
      const nextOpen = Date.parse(next.opensAt);
      if (currentClose > nextOpen) {
        ctx.addIssue({
          code: 'custom',
          path: ['drops'],
          message: `Drop "${current.slug}" overlaps with "${next.slug}". Only one drop may be live or upcoming at a time.`,
        });
      }
    }
  });

export type MediaPhoto = z.infer<typeof MediaPhotoSchema>;
export type MediaVideo = z.infer<typeof MediaVideoSchema>;
export type CmsVariant = z.infer<typeof VariantSchema> & { id: string };
export type CmsDrop = z.infer<typeof DropSchema>;
export type CmsProduct = Omit<z.infer<typeof ProductSchema>, 'variants'> & {
  variants: CmsVariant[];
};
export type CmsProject = z.infer<typeof ProjectSchema>;
export type CmsPage = z.infer<typeof PageSchema>;
export type CmsSiteSettings = z.infer<typeof SiteSettingsSchema>;
export type CmsCatalog = Omit<z.infer<typeof CmsCatalogSchema>, 'products'> & {
  products: CmsProduct[];
};

export class CmsValidationError extends Error {
  constructor(issues: z.core.$ZodIssue[]) {
    const lines = issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
      return `  - [${path}] ${issue.message}`;
    });
    super(`Invalid CMS content (${issues.length} issue(s)):\n${lines.join('\n')}`);
    this.name = 'CmsValidationError';
  }
}

/**
 * Validates raw CMS output with Zod and attaches immutable variant IDs (`productId:variantKey`).
 */
export function parseCmsCatalog(raw: unknown): CmsCatalog {
  const result = CmsCatalogSchema.safeParse(raw);
  if (!result.success) {
    throw new CmsValidationError(result.error.issues);
  }

  return {
    ...result.data,
    products: result.data.products.map((product) => ({
      ...product,
      variants: product.variants.map((variant) => ({
        ...variant,
        id: `${product.id}:${variant.key}`,
      })),
    })),
  };
}
