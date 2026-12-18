import { useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import type { DropState } from '../../lib/domain/drop-state';
import { formatPln } from '../../lib/domain/money';

export interface SelectableVariant {
  id: string;
  key: string;
  sku: string;
  label: string;
  priceMinor: number;
  editionSize: number;
  maxPerOrder: number;
  linkedPhotoKey?: string;
}

interface Props {
  productId: string;
  productTitle: string;
  variants: SelectableVariant[];
  dropState: DropState;
  onlyHeld?: boolean;
}

function getActionLabel(dropState: DropState, onlyHeld: boolean): string {
  switch (dropState) {
    case 'live':
      return pl.dropStates.live.cta;
    case 'upcoming':
      return pl.dropStates.upcoming.cta;
    case 'paused':
      return pl.dropStates.paused.cta;
    case 'sold_out':
      return onlyHeld ? pl.dropStates.soldOut.heldCta : pl.dropStates.soldOut.cta;
    case 'closed':
      return pl.dropStates.closed.cta;
    case 'none':
    default:
      return pl.dropStates.none.cta;
  }
}

export default function VariantSelector({
  productId,
  productTitle,
  variants,
  dropState,
  onlyHeld = false,
}: Props) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [feedback, setFeedback] = useState('');

  if (variants.length === 0) return null;

  const selected = variants[selectedIndex] ?? variants[0];
  const canReservePreview = dropState === 'live';

  function handleSelect(index: number) {
    const next = variants[index];
    if (!next) return;
    setSelectedIndex(index);
    setFeedback('');
    if (next.linkedPhotoKey && typeof document !== 'undefined') {
      document.dispatchEvent(
        new CustomEvent('pyc:variant-photo', {
          bubbles: true,
          detail: { productId, photoKey: next.linkedPhotoKey },
        }),
      );
    }
  }

  function handleAction() {
    if (!canReservePreview) return;
    setFeedback(
      `${pl.product.selectedPrefix}: ${selected.label} — ${pl.dropStates.live.previewNote}`,
    );
  }

  return (
    <div class="space-y-4" data-variant-selector={productId}>
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <p
          class="tabular-nums text-[var(--text-xl)] font-bold text-[var(--text-primary)]"
          data-variant-price
        >
          {formatPln(selected.priceMinor)}
        </p>
        <p class="tabular-nums text-xs font-medium text-[var(--text-muted)]">
          {pl.product.editionPrefix}: {selected.editionSize} szt. · {pl.product.maxPerOrderPrefix}:{' '}
          {selected.maxPerOrder}
        </p>
      </div>

      <fieldset class="space-y-2 border-0 p-0">
        <legend class="text-xs font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
          {pl.product.variantsHeading} — {productTitle}
        </legend>
        <div
          role="radiogroup"
          aria-label={`${pl.product.variantsHeading}: ${productTitle}`}
          class="flex flex-col gap-2"
        >
          {variants.map((variant, index) => {
            const active = index === selectedIndex;
            return (
              <button
                key={variant.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-variant-option={variant.key}
                onClick={() => handleSelect(index)}
                class={[
                  'btn-press flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-sm)] border px-3.5 py-2.5 text-left text-sm font-medium',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border-control)] bg-[var(--bg-surface)] text-[var(--text-secondary)]',
                ].join(' ')}
              >
                <span>{variant.label}</span>
                <span class="tabular-nums shrink-0 font-semibold text-[var(--text-primary)]">
                  {formatPln(variant.priceMinor)}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div class="space-y-2">
        <button
          type="button"
          disabled={!canReservePreview}
          onClick={handleAction}
          class="btn-press inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-full border border-transparent bg-[var(--bg-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] shadow-[var(--shadow-ink)] disabled:cursor-not-allowed disabled:opacity-55"
        >
          {getActionLabel(dropState, onlyHeld)}
        </button>
        <p
          aria-live="polite"
          class="min-h-[1.25rem] text-xs text-[var(--text-secondary)]"
          data-variant-feedback
        >
          {feedback}
        </p>
      </div>
    </div>
  );
}
