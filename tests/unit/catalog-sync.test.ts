import { describe, expect, it } from 'vitest';
import { APPENDIX_C_RAW_CATALOG } from '../../src/lib/cms/fixtures';
import { parseCmsCatalog } from '../../src/lib/cms/schemas';
import {
  buildCatalogSyncStatements,
  CatalogFreezeError,
  planCatalogSync,
  type ExistingDropRow,
  type ExistingProductRow,
  type ExistingVariantRow,
} from '../../src/lib/domain/catalog-sync';

function toExistingState(catalog: ReturnType<typeof parseCmsCatalog>, syncedAt: number) {
  const existingDrops: ExistingDropRow[] = catalog.drops.map((d) => ({
    id: d.id,
    slug: d.slug,
    title: d.title,
    opens_at: Date.parse(d.opensAt),
    closes_at: d.closesAt ? Date.parse(d.closesAt) : null,
    announce_at: d.announceAt ? Date.parse(d.announceAt) : null,
    max_items_per_order: d.maxItemsPerOrder,
    hold_minutes: d.holdMinutes,
    catalog_version: 1,
  }));
  const existingProducts: ExistingProductRow[] = catalog.products.map((p) => ({
    id: p.id,
    drop_id: p.dropId,
    slug: p.slug,
    title: p.title,
    position: p.position,
  }));
  const existingVariants: ExistingVariantRow[] = catalog.products.flatMap((p) =>
    p.variants.map((v) => ({
      id: v.id,
      sku: v.sku,
      product_id: p.id,
      label: v.label,
      price_minor: Math.round(v.pricePln * 100),
      edition_size: v.editionSize,
      max_per_order: v.maxPerOrder,
      parcel_size: v.parcelSize,
      weight_g: v.weightG ?? null,
      is_active: v.isActive ? 1 : 0,
    })),
  );
  return { existingDrops, existingProducts, existingVariants, syncedAt };
}

describe('catalog-sync planner and SQL builder', () => {
  const baseCatalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const beforeOpenMs = Date.parse('2026-12-20T16:00:00Z');
  const afterOpenMs = Date.parse('2026-12-20T18:00:00Z');

  it('produces readable add diffs on an empty database and zero runtime column writes', () => {
    const plan = planCatalogSync({
      catalog: baseCatalog,
      existingDrops: [],
      existingProducts: [],
      existingVariants: [],
      nowMs: beforeOpenMs,
    });

    expect(plan.isNoOp).toBe(false);
    expect(plan.diffLines.some((line) => line.includes('D01-MIKOLAJ-STD-MAG'))).toBe(true);

    const statements = buildCatalogSyncStatements(plan, {
      nowMs: beforeOpenMs,
      actor: 'test',
      auditId: 'audit-1',
    });
    const variantSql = statements
      .map((s) => s.sql)
      .filter((sql) => sql.includes('INSERT INTO variants'));
    expect(variantSql.length).toBeGreaterThan(0);
    for (const sql of variantSql) {
      expect(sql).not.toMatch(/\bsold\b|\breserved\b|\bstock_adjustment\b/);
    }
    const dropSql = statements.map((s) => s.sql).filter((sql) => sql.includes('INSERT INTO drops'));
    for (const sql of dropSql) {
      expect(sql).not.toMatch(/\bsales_enabled\b|\bclosed_early_at\b|\bannounced_at\b/);
    }
  });

  it('is strictly idempotent on an unchanged catalog', () => {
    const existing = toExistingState(baseCatalog, beforeOpenMs);
    const plan = planCatalogSync({
      catalog: baseCatalog,
      existingDrops: existing.existingDrops,
      existingProducts: existing.existingProducts,
      existingVariants: existing.existingVariants,
      nowMs: afterOpenMs,
    });

    expect(plan.isNoOp).toBe(true);
    expect(plan.diffLines).toEqual([]);
    expect(buildCatalogSyncStatements(plan, { nowMs: afterOpenMs, actor: 'test' })).toEqual([]);
  });

  it('blocks price and edition changes after opens_at without override', () => {
    const existing = toExistingState(baseCatalog, beforeOpenMs);
    const modified = structuredClone(baseCatalog);
    modified.products[0].variants[0].pricePln = 59;
    modified.products[0].variants[0].editionSize = 10;

    expect(() =>
      planCatalogSync({
        catalog: modified,
        existingDrops: existing.existingDrops,
        existingProducts: existing.existingProducts,
        existingVariants: existing.existingVariants,
        nowMs: afterOpenMs,
      }),
    ).toThrow(CatalogFreezeError);

    expect(() =>
      planCatalogSync({
        catalog: modified,
        existingDrops: existing.existingDrops,
        existingProducts: existing.existingProducts,
        existingVariants: existing.existingVariants,
        nowMs: afterOpenMs,
        allowLiveChanges: true,
        overrideReason: '   ',
      }),
    ).toThrow(/reason/i);
  });

  it('allows live price change only with allowLiveChanges=true and non-empty reason', () => {
    const existing = toExistingState(baseCatalog, beforeOpenMs);
    const modified = structuredClone(baseCatalog);
    modified.products[0].variants[0].pricePln = 59;

    const plan = planCatalogSync({
      catalog: modified,
      existingDrops: existing.existingDrops,
      existingProducts: existing.existingProducts,
      existingVariants: existing.existingVariants,
      nowMs: afterOpenMs,
      allowLiveChanges: true,
      overrideReason: 'Fix pricing typo approved by owner',
    });

    expect(plan.overrideUsed).toBe(true);
    expect(plan.diffLines.some((l) => l.includes('49.00 -> 59.00 PLN'))).toBe(true);

    const statements = buildCatalogSyncStatements(plan, {
      nowMs: afterOpenMs,
      actor: 'owner',
      auditId: 'audit-override',
    });
    const auditStmt = statements[statements.length - 1];
    expect(auditStmt.params[3]).toBe('catalog.sync.override');
  });

  it('soft-deactivates removed active variants instead of deleting rows', () => {
    const existing = toExistingState(baseCatalog, beforeOpenMs);
    const trimmed = structuredClone(baseCatalog);
    trimmed.products[0].variants = trimmed.products[0].variants.slice(1);

    const plan = planCatalogSync({
      catalog: trimmed,
      existingDrops: existing.existingDrops,
      existingProducts: existing.existingProducts,
      existingVariants: existing.existingVariants,
      nowMs: beforeOpenMs,
    });

    expect(plan.variantIdsToDeactivate).toEqual(['prod-mikolaj-crash:std-mag']);
    const statements = buildCatalogSyncStatements(plan, { nowMs: beforeOpenMs, actor: 'test' });
    expect(statements.some((s) => s.sql.includes('UPDATE variants SET is_active = 0'))).toBe(true);
    expect(statements.some((s) => s.sql.includes('DELETE FROM variants'))).toBe(false);
  });
});
