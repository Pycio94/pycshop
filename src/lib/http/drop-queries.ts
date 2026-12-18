import {
  computeEdgeCacheMaxAge,
  getDropState,
  selectCurrentDrop,
  type DropState,
} from '../domain/drop-state';
import { classifyVariantStock, type PublicVariantStock } from '../domain/stock';
import { logInfo, logWarn } from './logger';

interface DropRow {
  id: string;
  slug: string;
  title: string;
  opens_at: number;
  closes_at: number | null;
  announce_at: number | null;
  max_items_per_order: number;
  hold_minutes: number;
  sales_enabled: number;
  closed_early_at: number | null;
}

interface VariantJoinRow {
  id: string;
  sku: string;
  price_minor: number;
  edition_size: number;
  stock_adjustment: number;
  sold: number;
  reserved: number;
  max_per_order: number;
  is_active: number;
}

export interface DropApiPayload {
  serverNow: number;
  state: DropState;
  onlyHeld: boolean;
  drop: {
    id: string;
    slug: string;
    title: string;
    opensAt: number;
    closesAt: number | null;
    maxItemsPerOrder: number;
    holdMinutes: number;
  } | null;
}

export interface StockApiPayload {
  serverNow: number;
  dropId: string | null;
  state: DropState;
  onlyHeld: boolean;
  variants: Record<string, PublicVariantStock>;
}

export interface DropSnapshotResult {
  dropPayload: DropApiPayload;
  stockPayload: StockApiPayload;
  cacheMaxAgeSec: number;
  rowsRead: number;
  sqlDurationMs: number;
}

/**
 * Queries current drop and variant stock state from D1 in at most 2 lightweight reads.
 * Logs `rowsRead` and `sqlDurationMs` so Free-tier D1 quotas stay observable.
 */
export async function queryCurrentDropSnapshot(
  db: D1Database,
  nowMs = Date.now(),
): Promise<DropSnapshotResult> {
  const startedAt = Date.now();
  let rowsRead = 0;

  try {
    const dropsRes = await db
      .prepare(
        `SELECT id, slug, title, opens_at, closes_at, announce_at, max_items_per_order, hold_minutes, sales_enabled, closed_early_at
         FROM drops
         ORDER BY opens_at DESC
         LIMIT 10`,
      )
      .all<DropRow>();

    rowsRead += Number((dropsRes.meta as { rows_read?: number } | undefined)?.rows_read ?? 0);

    const dropRows = dropsRes.results ?? [];
    const mapped = dropRows.map((row) => ({
      ...row,
      opensAt: row.opens_at,
      closesAt: row.closes_at,
      closedEarlyAt: row.closed_early_at,
      salesEnabled: row.sales_enabled === 1,
      isArchived: false,
    }));

    const selected = selectCurrentDrop(mapped, nowMs);

    if (!selected) {
      const sqlDurationMs = Math.max(0, Date.now() - startedAt);
      logInfo({
        event: 'd1.drop_snapshot',
        dropId: null,
        state: 'none',
        rowsRead,
        sqlDurationMs,
      });

      return {
        dropPayload: {
          serverNow: nowMs,
          state: 'none',
          onlyHeld: false,
          drop: null,
        },
        stockPayload: {
          serverNow: nowMs,
          dropId: null,
          state: 'none',
          onlyHeld: false,
          variants: {},
        },
        cacheMaxAgeSec: 5,
        rowsRead,
        sqlDurationMs,
      };
    }

    const variantsRes = await db
      .prepare(
        `SELECT v.id, v.sku, v.price_minor, v.edition_size, v.stock_adjustment, v.sold, v.reserved, v.max_per_order, v.is_active
         FROM variants v
         JOIN products p ON p.id = v.product_id
         WHERE p.drop_id = ?`,
      )
      .bind(selected.id)
      .all<VariantJoinRow>();

    rowsRead += Number((variantsRes.meta as { rows_read?: number } | undefined)?.rows_read ?? 0);

    const variantRows = variantsRes.results ?? [];
    let totalAvailable = 0;
    let totalReserved = 0;
    const variants: Record<string, PublicVariantStock> = {};

    for (const row of variantRows) {
      const classification = classifyVariantStock({
        editionSize: row.edition_size,
        stockAdjustment: row.stock_adjustment,
        sold: row.sold,
        reserved: row.reserved,
        isActive: row.is_active === 1,
      });

      if (row.is_active === 1) {
        totalAvailable += classification.available;
        totalReserved += Math.max(0, row.reserved);
      }

      variants[row.id] = {
        id: row.id,
        sku: row.sku,
        priceMinor: row.price_minor,
        state: classification.state,
        remainingExact: classification.remainingExact,
        maxPerOrder: row.max_per_order,
      };
    }

    const stateResult = getDropState(selected, nowMs, {
      available: totalAvailable,
      reserved: totalReserved,
    });
    const cacheMaxAgeSec = computeEdgeCacheMaxAge(selected, nowMs, 5);
    const sqlDurationMs = Math.max(0, Date.now() - startedAt);

    logInfo({
      event: 'd1.drop_snapshot',
      dropId: selected.id,
      state: stateResult.state,
      onlyHeld: stateResult.onlyHeld,
      rowsRead,
      sqlDurationMs,
    });

    return {
      dropPayload: {
        serverNow: nowMs,
        state: stateResult.state,
        onlyHeld: stateResult.onlyHeld,
        drop: {
          id: selected.id,
          slug: selected.slug,
          title: selected.title,
          opensAt: selected.opens_at,
          closesAt: selected.closes_at,
          maxItemsPerOrder: selected.max_items_per_order,
          holdMinutes: selected.hold_minutes,
        },
      },
      stockPayload: {
        serverNow: nowMs,
        dropId: selected.id,
        state: stateResult.state,
        onlyHeld: stateResult.onlyHeld,
        variants,
      },
      cacheMaxAgeSec,
      rowsRead,
      sqlDurationMs,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('no such table')) {
      logWarn({ event: 'd1.drop_snapshot_unmigrated', reason: message });
      return {
        dropPayload: { serverNow: nowMs, state: 'none', onlyHeld: false, drop: null },
        stockPayload: {
          serverNow: nowMs,
          dropId: null,
          state: 'none',
          onlyHeld: false,
          variants: {},
        },
        cacheMaxAgeSec: 5,
        rowsRead,
        sqlDurationMs: Math.max(0, Date.now() - startedAt),
      };
    }
    throw error;
  }
}
