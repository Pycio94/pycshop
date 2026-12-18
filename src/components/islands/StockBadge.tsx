import { pl } from '../../i18n/pl';
import type { VariantStockState } from '../../lib/domain/stock';

interface Props {
  state: VariantStockState;
  remainingExact?: number | null;
}

const TONE_CLASSES: Record<VariantStockState, string> = {
  in_stock: 'bg-[var(--status-ok-bg)] text-[var(--status-ok-text)] border-transparent',
  low: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-text)] border-transparent',
  held: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-text)] border-transparent',
  sold_out: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-transparent',
};

function getLabel(state: VariantStockState, remainingExact: number | null | undefined): string {
  switch (state) {
    case 'in_stock':
      return pl.stockBadges.inStock;
    case 'low':
      if (remainingExact === 1) return pl.stockBadges.lastPiece;
      if (typeof remainingExact === 'number' && remainingExact > 1) {
        return `${pl.stockBadges.fewLeftPrefix} ${remainingExact} ${pl.stockBadges.fewLeftSuffix}`;
      }
      return pl.stockBadges.inStock;
    case 'held':
      return pl.stockBadges.held;
    case 'sold_out':
    default:
      return pl.stockBadges.soldOut;
  }
}

export default function StockBadge({ state, remainingExact = null }: Props) {
  return (
    <span
      data-stock-badge={state}
      class={[
        'tabular-nums inline-flex min-h-7 items-center rounded-full border px-3 py-1 text-xs font-semibold tracking-wide transition-colors duration-150',
        TONE_CLASSES[state],
      ].join(' ')}
    >
      {getLabel(state, remainingExact)}
    </span>
  );
}
