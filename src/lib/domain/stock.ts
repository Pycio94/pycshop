export type VariantStockState = 'in_stock' | 'low' | 'held' | 'sold_out';

export const LOW_STOCK_THRESHOLD = 3;

export interface VariantInventoryInput {
  editionSize: number;
  stockAdjustment: number;
  sold: number;
  reserved: number;
  isActive: boolean;
}

export interface VariantStockClassification {
  state: VariantStockState;
  available: number;
  /** Exact remaining count exposed publicly ONLY when 1..3 remain (SPEC.md §3.6). */
  remainingExact: number | null;
}

export interface PublicVariantStock {
  id: string;
  sku: string;
  priceMinor: number;
  state: VariantStockState;
  remainingExact: number | null;
  maxPerOrder: number;
}

/**
 * Classifies variant inventory into public display buckets without exposing exact counts above 3.
 */
export function classifyVariantStock(input: VariantInventoryInput): VariantStockClassification {
  if (!input.isActive) {
    return { state: 'sold_out', available: 0, remainingExact: null };
  }

  const rawAvailable = input.editionSize + input.stockAdjustment - input.sold - input.reserved;
  const available = Math.max(0, rawAvailable);

  if (available <= 0) {
    return {
      state: input.reserved > 0 ? 'held' : 'sold_out',
      available: 0,
      remainingExact: null,
    };
  }

  if (available <= LOW_STOCK_THRESHOLD) {
    return {
      state: 'low',
      available,
      remainingExact: available,
    };
  }

  return {
    state: 'in_stock',
    available,
    remainingExact: null,
  };
}
