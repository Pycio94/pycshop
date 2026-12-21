import type { CmsCatalog } from '../cms/schemas.ts';

export interface ExistingDropRow {
  id: string;
  slug: string;
  title: string;
  opens_at: number;
  closes_at: number | null;
  announce_at: number | null;
  max_items_per_order: number;
  hold_minutes: number;
  catalog_version: number;
}

export interface ExistingProductRow {
  id: string;
  drop_id: string;
  slug: string;
  title: string;
  position: number;
}

export interface ExistingVariantRow {
  id: string;
  sku: string;
  product_id: string;
  label: string;
  price_minor: number;
  edition_size: number;
  max_per_order: number;
  parcel_size: 'XS' | 'A' | 'B' | 'C';
  weight_g: number | null;
  is_active: number;
}

export interface DropSyncWrite {
  id: string;
  slug: string;
  title: string;
  opens_at: number;
  closes_at: number | null;
  announce_at: number | null;
  max_items_per_order: number;
  hold_minutes: number;
  catalog_version: number;
  synced_at: number;
}

export interface ProductSyncWrite {
  id: string;
  drop_id: string;
  slug: string;
  title: string;
  position: number;
}

export interface VariantSyncWrite {
  id: string;
  sku: string;
  product_id: string;
  label: string;
  price_minor: number;
  edition_size: number;
  max_per_order: number;
  parcel_size: 'XS' | 'A' | 'B' | 'C';
  weight_g: number | null;
  is_active: 0 | 1;
}

export interface FreezeViolation {
  dropId: string;
  sku: string;
  field: 'price_minor' | 'edition_size';
  from: number;
  to: number;
  message: string;
}

export interface CatalogSyncPlan {
  isNoOp: boolean;
  overrideUsed: boolean;
  overrideReason: string | null;
  diffLines: string[];
  freezeViolations: FreezeViolation[];
  dropsToUpsert: DropSyncWrite[];
  productsToUpsert: ProductSyncWrite[];
  variantsToUpsert: VariantSyncWrite[];
  variantIdsToDeactivate: string[];
}

export interface SqlStatement {
  sql: string;
  params: unknown[];
}

export interface CatalogSyncOptions {
  nowMs?: number;
  actor?: string;
  allowLiveChanges?: boolean;
  overrideReason?: string;
}

export interface CatalogSyncResult {
  isNoOp: boolean;
  overrideUsed: boolean;
  diffLines: string[];
  statementsApplied: number;
}

export class CatalogFreezeError extends Error {
  readonly violations: FreezeViolation[];

  constructor(violations: FreezeViolation[], message?: string) {
    const details = violations.map((v) => `  - ${v.message}`).join('\n');
    super(
      message ??
        `Catalog freeze violation: refusing live price/edition changes after opens_at.\n${details}`,
    );
    this.name = 'CatalogFreezeError';
    this.violations = violations;
  }
}

function formatGroszAsPln(minor: number): string {
  return (minor / 100).toFixed(2);
}

/**
 * Computes an idempotent, freeze-checked sync plan that touches ONLY sync-owned columns.
 * Never reads or writes `sold`, `reserved`, `stock_adjustment`, `sales_enabled`, `closed_early_at`, or `announced_at`.
 */
export function planCatalogSync(input: {
  catalog: CmsCatalog;
  existingDrops: ExistingDropRow[];
  existingProducts: ExistingProductRow[];
  existingVariants: ExistingVariantRow[];
  nowMs: number;
  allowLiveChanges?: boolean;
  overrideReason?: string;
}): CatalogSyncPlan {
  const {
    catalog,
    existingDrops,
    existingProducts,
    existingVariants,
    nowMs,
    allowLiveChanges = false,
    overrideReason,
  } = input;

  // Reject overlapping non-archived drops defensively even if caller bypassed Zod.
  const activeDrops = catalog.drops
    .filter((d) => !d.isArchived)
    .sort((a, b) => Date.parse(a.opensAt) - Date.parse(b.opensAt));
  for (let i = 0; i < activeDrops.length - 1; i++) {
    const current = activeDrops[i];
    const next = activeDrops[i + 1];
    const currentClose = current.closesAt ? Date.parse(current.closesAt) : Infinity;
    if (currentClose > Date.parse(next.opensAt)) {
      throw new Error(
        `Overlapping active drops "${current.slug}" and "${next.slug}" cannot be synced.`,
      );
    }
  }

  const existingDropMap = new Map(existingDrops.map((d) => [d.id, d]));
  const existingProductMap = new Map(existingProducts.map((p) => [p.id, p]));
  const existingVariantMap = new Map(existingVariants.map((v) => [v.id, v]));
  const incomingVariantIds = new Set<string>();
  const productDropMap = new Map<string, string>();

  const diffLines: string[] = [];
  const freezeViolations: FreezeViolation[] = [];
  const dropsToUpsert: DropSyncWrite[] = [];
  const productsToUpsert: ProductSyncWrite[] = [];
  const variantsToUpsert: VariantSyncWrite[] = [];
  const variantIdsToDeactivate: string[] = [];

  for (const drop of catalog.drops) {
    const opensAtMs = Date.parse(drop.opensAt);
    const closesAtMs = drop.closesAt ? Date.parse(drop.closesAt) : null;
    const announceAtMs = drop.announceAt ? Date.parse(drop.announceAt) : null;
    const existing = existingDropMap.get(drop.id);

    if (!existing) {
      diffLines.push(`add drop ${drop.id} (${drop.title})`);
      dropsToUpsert.push({
        id: drop.id,
        slug: drop.slug,
        title: drop.title,
        opens_at: opensAtMs,
        closes_at: closesAtMs,
        announce_at: announceAtMs,
        max_items_per_order: drop.maxItemsPerOrder,
        hold_minutes: drop.holdMinutes,
        catalog_version: 1,
        synced_at: nowMs,
      });
      continue;
    }

    const changed =
      existing.slug !== drop.slug ||
      existing.title !== drop.title ||
      existing.opens_at !== opensAtMs ||
      existing.closes_at !== closesAtMs ||
      existing.announce_at !== announceAtMs ||
      existing.max_items_per_order !== drop.maxItemsPerOrder ||
      existing.hold_minutes !== drop.holdMinutes;

    if (changed) {
      diffLines.push(`update drop ${drop.id} (${existing.title} -> ${drop.title})`);
      dropsToUpsert.push({
        id: drop.id,
        slug: drop.slug,
        title: drop.title,
        opens_at: opensAtMs,
        closes_at: closesAtMs,
        announce_at: announceAtMs,
        max_items_per_order: drop.maxItemsPerOrder,
        hold_minutes: drop.holdMinutes,
        catalog_version: existing.catalog_version + 1,
        synced_at: nowMs,
      });
    }
  }

  for (const product of catalog.products) {
    productDropMap.set(product.id, product.dropId);
    const existing = existingProductMap.get(product.id);
    if (!existing) {
      diffLines.push(`add product ${product.id} (${product.title})`);
      productsToUpsert.push({
        id: product.id,
        drop_id: product.dropId,
        slug: product.slug,
        title: product.title,
        position: product.position,
      });
      continue;
    }

    const changed =
      existing.drop_id !== product.dropId ||
      existing.slug !== product.slug ||
      existing.title !== product.title ||
      existing.position !== product.position;

    if (changed) {
      diffLines.push(`update product ${product.id} (${product.title})`);
      productsToUpsert.push({
        id: product.id,
        drop_id: product.dropId,
        slug: product.slug,
        title: product.title,
        position: product.position,
      });
    }
  }

  for (const product of catalog.products) {
    const existingDrop = existingDropMap.get(product.dropId);
    const isDropLiveOrPastOpen = existingDrop !== undefined && existingDrop.opens_at <= nowMs;

    for (const variant of product.variants) {
      incomingVariantIds.add(variant.id);
      const priceMinor = Math.round(variant.pricePln * 100);
      const isActive: 0 | 1 = variant.isActive ? 1 : 0;
      const weightG = variant.weightG ?? null;
      const existing = existingVariantMap.get(variant.id);

      if (!existing) {
        diffLines.push(
          `add SKU ${variant.sku}: ${formatGroszAsPln(priceMinor)} PLN, edition ${variant.editionSize}`,
        );
        variantsToUpsert.push({
          id: variant.id,
          sku: variant.sku,
          product_id: product.id,
          label: variant.label,
          price_minor: priceMinor,
          edition_size: variant.editionSize,
          max_per_order: variant.maxPerOrder,
          parcel_size: variant.parcelSize,
          weight_g: weightG,
          is_active: isActive,
        });
        continue;
      }

      const changes: string[] = [];
      if (existing.sku !== variant.sku) {
        changes.push(`sku of ${variant.id}: ${existing.sku} -> ${variant.sku}`);
      }
      if (existing.label !== variant.label) {
        changes.push(`label of SKU ${variant.sku}: "${existing.label}" -> "${variant.label}"`);
      }
      if (existing.price_minor !== priceMinor) {
        changes.push(
          `price of SKU ${variant.sku}: ${formatGroszAsPln(existing.price_minor)} -> ${formatGroszAsPln(priceMinor)} PLN`,
        );
        if (isDropLiveOrPastOpen && existingDrop) {
          freezeViolations.push({
            dropId: existingDrop.id,
            sku: variant.sku,
            field: 'price_minor',
            from: existing.price_minor,
            to: priceMinor,
            message: `price of SKU ${variant.sku}: ${formatGroszAsPln(existing.price_minor)} -> ${formatGroszAsPln(priceMinor)} PLN (drop ${existingDrop.id} already opened)`,
          });
        }
      }
      if (existing.edition_size !== variant.editionSize) {
        changes.push(
          `edition_size of SKU ${variant.sku}: ${existing.edition_size} -> ${variant.editionSize}`,
        );
        if (isDropLiveOrPastOpen && existingDrop) {
          freezeViolations.push({
            dropId: existingDrop.id,
            sku: variant.sku,
            field: 'edition_size',
            from: existing.edition_size,
            to: variant.editionSize,
            message: `edition_size of SKU ${variant.sku}: ${existing.edition_size} -> ${variant.editionSize} (drop ${existingDrop.id} already opened)`,
          });
        }
      }
      if (existing.max_per_order !== variant.maxPerOrder) {
        changes.push(
          `max_per_order of SKU ${variant.sku}: ${existing.max_per_order} -> ${variant.maxPerOrder}`,
        );
      }
      if (existing.parcel_size !== variant.parcelSize) {
        changes.push(
          `parcel_size of SKU ${variant.sku}: ${existing.parcel_size} -> ${variant.parcelSize}`,
        );
      }
      if (existing.weight_g !== weightG) {
        changes.push(
          `weight_g of SKU ${variant.sku}: ${existing.weight_g ?? 'null'} -> ${weightG ?? 'null'}`,
        );
      }
      if (existing.is_active !== isActive) {
        changes.push(`is_active of SKU ${variant.sku}: ${existing.is_active} -> ${isActive}`);
      }
      if (existing.product_id !== product.id) {
        changes.push(`product_id of SKU ${variant.sku}: ${existing.product_id} -> ${product.id}`);
      }

      if (changes.length > 0) {
        diffLines.push(...changes);
        variantsToUpsert.push({
          id: variant.id,
          sku: variant.sku,
          product_id: product.id,
          label: variant.label,
          price_minor: priceMinor,
          edition_size: variant.editionSize,
          max_per_order: variant.maxPerOrder,
          parcel_size: variant.parcelSize,
          weight_g: weightG,
          is_active: isActive,
        });
      }
    }
  }

  // Soft-deactivate variants removed from CMS; never delete rows referenced by orders/reservations.
  for (const existing of existingVariants) {
    if (!incomingVariantIds.has(existing.id) && existing.is_active === 1) {
      diffLines.push(`deactivate SKU ${existing.sku} (removed from CMS)`);
      variantIdsToDeactivate.push(existing.id);
    }
  }

  const trimmedReason = overrideReason?.trim() ?? '';
  let overrideUsed = false;
  if (freezeViolations.length > 0) {
    if (!allowLiveChanges) {
      throw new CatalogFreezeError(freezeViolations);
    }
    if (trimmedReason.length === 0) {
      throw new CatalogFreezeError(
        freezeViolations,
        'Catalog freeze override requires a non-empty reason.',
      );
    }
    overrideUsed = true;
  }

  const isNoOp =
    dropsToUpsert.length === 0 &&
    productsToUpsert.length === 0 &&
    variantsToUpsert.length === 0 &&
    variantIdsToDeactivate.length === 0;

  return {
    isNoOp,
    overrideUsed,
    overrideReason: overrideUsed ? trimmedReason : null,
    diffLines,
    freezeViolations,
    dropsToUpsert,
    productsToUpsert,
    variantsToUpsert,
    variantIdsToDeactivate,
  };
}

/**
 * Emits parameterized SQLite UPSERT statements that only write sync-owned columns plus an audit row.
 */
export function buildCatalogSyncStatements(
  plan: CatalogSyncPlan,
  options: { nowMs: number; actor: string; auditId?: string },
): SqlStatement[] {
  if (plan.isNoOp) {
    return [];
  }

  const statements: SqlStatement[] = [];

  for (const drop of plan.dropsToUpsert) {
    statements.push({
      sql: `INSERT INTO drops (id, slug, title, opens_at, closes_at, announce_at, max_items_per_order, hold_minutes, catalog_version, synced_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  slug = excluded.slug,
  title = excluded.title,
  opens_at = excluded.opens_at,
  closes_at = excluded.closes_at,
  announce_at = excluded.announce_at,
  max_items_per_order = excluded.max_items_per_order,
  hold_minutes = excluded.hold_minutes,
  catalog_version = excluded.catalog_version,
  synced_at = excluded.synced_at`,
      params: [
        drop.id,
        drop.slug,
        drop.title,
        drop.opens_at,
        drop.closes_at,
        drop.announce_at,
        drop.max_items_per_order,
        drop.hold_minutes,
        drop.catalog_version,
        drop.synced_at,
      ],
    });
  }

  for (const product of plan.productsToUpsert) {
    statements.push({
      sql: `INSERT INTO products (id, drop_id, slug, title, position)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  drop_id = excluded.drop_id,
  slug = excluded.slug,
  title = excluded.title,
  position = excluded.position`,
      params: [product.id, product.drop_id, product.slug, product.title, product.position],
    });
  }

  for (const variant of plan.variantsToUpsert) {
    statements.push({
      sql: `INSERT INTO variants (id, sku, product_id, label, price_minor, edition_size, max_per_order, parcel_size, weight_g, is_active)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  sku = excluded.sku,
  product_id = excluded.product_id,
  label = excluded.label,
  price_minor = excluded.price_minor,
  edition_size = excluded.edition_size,
  max_per_order = excluded.max_per_order,
  parcel_size = excluded.parcel_size,
  weight_g = excluded.weight_g,
  is_active = excluded.is_active`,
      params: [
        variant.id,
        variant.sku,
        variant.product_id,
        variant.label,
        variant.price_minor,
        variant.edition_size,
        variant.max_per_order,
        variant.parcel_size,
        variant.weight_g,
        variant.is_active,
      ],
    });
  }

  for (const variantId of plan.variantIdsToDeactivate) {
    statements.push({
      sql: 'UPDATE variants SET is_active = 0 WHERE id = ?',
      params: [variantId],
    });
  }

  const auditId = options.auditId ?? crypto.randomUUID();
  const action = plan.overrideUsed ? 'catalog.sync.override' : 'catalog.sync';
  statements.push({
    sql: `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      auditId,
      options.nowMs,
      options.actor,
      action,
      'catalog',
      plan.dropsToUpsert[0]?.id ?? 'all',
      null,
      JSON.stringify({
        diffLines: plan.diffLines,
        overrideReason: plan.overrideReason,
        violations: plan.freezeViolations,
      }),
    ],
  });

  return statements;
}

/**
 * Reads current sync-owned rows from D1, plans the diff, and applies changes in one atomic batch.
 */
export async function applyCatalogSyncToD1(
  db: D1Database,
  catalog: CmsCatalog,
  options: CatalogSyncOptions = {},
): Promise<CatalogSyncResult> {
  const nowMs = options.nowMs ?? Date.now();
  const actor = options.actor ?? 'sync-catalog';

  const [dropsRes, productsRes, variantsRes] = await db.batch([
    db.prepare(
      'SELECT id, slug, title, opens_at, closes_at, announce_at, max_items_per_order, hold_minutes, catalog_version FROM drops',
    ),
    db.prepare('SELECT id, drop_id, slug, title, position FROM products'),
    db.prepare(
      'SELECT id, sku, product_id, label, price_minor, edition_size, max_per_order, parcel_size, weight_g, is_active FROM variants',
    ),
  ]);

  const plan = planCatalogSync({
    catalog,
    existingDrops: (dropsRes.results ?? []) as unknown as ExistingDropRow[],
    existingProducts: (productsRes.results ?? []) as unknown as ExistingProductRow[],
    existingVariants: (variantsRes.results ?? []) as unknown as ExistingVariantRow[],
    nowMs,
    allowLiveChanges: options.allowLiveChanges,
    overrideReason: options.overrideReason,
  });

  if (plan.isNoOp) {
    return {
      isNoOp: true,
      overrideUsed: false,
      diffLines: [],
      statementsApplied: 0,
    };
  }

  const statements = buildCatalogSyncStatements(plan, { nowMs, actor });
  await db.batch(statements.map((stmt) => db.prepare(stmt.sql).bind(...stmt.params)));

  return {
    isNoOp: false,
    overrideUsed: plan.overrideUsed,
    diffLines: plan.diffLines,
    statementsApplied: statements.length,
  };
}
