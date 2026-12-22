import { useEffect, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import {
  buildDirectOrderMailto,
  getDirectContactEmail,
  isDirectContactMode,
} from '../../lib/client/contact-mode';
import { subscribeLiveDrop, type LiveDropSnapshot } from '../../lib/client/live-drop-store';
import type { DropState } from '../../lib/domain/drop-state';
import { formatPln } from '../../lib/domain/money';
import AddToCart from './AddToCart';
import type { DirectOrderEventDetail } from './DirectOrderDialog';
import StockBadge from './StockBadge';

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
  live?: boolean;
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
  live = true,
}: Props) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [liveSnapshot, setLiveSnapshot] = useState<LiveDropSnapshot | null>(null);

  useEffect(() => {
    if (!live) return;
    return subscribeLiveDrop((next) => setLiveSnapshot(next));
  }, [live]);

  if (variants.length === 0) return null;

  const selected = variants[selectedIndex] ?? variants[0];
  const liveVariant = live ? liveSnapshot?.variants[selected.id] : undefined;
  const effectiveDropState: DropState =
    live && liveSnapshot?.state ? liveSnapshot.state : dropState;
  const effectiveOnlyHeld = live && liveSnapshot ? liveSnapshot.onlyHeld : onlyHeld;
  const displayPriceMinor = liveVariant?.priceMinor ?? selected.priceMinor;
  const variantUnavailable = liveVariant?.state === 'sold_out' || liveVariant?.state === 'held';
  const canAddToCart = effectiveDropState === 'live' && !variantUnavailable;
  const maxItemsPerOrder = live ? liveSnapshot?.drop?.maxItemsPerOrder : undefined;
  const directContactMode = isDirectContactMode();
  const contactEmail = getDirectContactEmail();
  const directMailtoHref = buildDirectOrderMailto({
    productTitle,
    variantLabel: selected.label,
    priceFormatted: formatPln(displayPriceMinor),
    sku: selected.sku,
    contactEmail,
  });

  function openDirectOrder(event: MouseEvent) {
    if (typeof window === 'undefined') return;
    const detail: DirectOrderEventDetail = {
      variantId: selected.id,
      productTitle,
      variantLabel: selected.label,
      sku: selected.sku,
      priceFormatted: formatPln(displayPriceMinor),
      maxPerOrder: liveVariant?.maxPerOrder ?? selected.maxPerOrder,
      opener: event.currentTarget as HTMLElement | null,
    };
    window.dispatchEvent(new CustomEvent('pyc:open-direct-order', { detail }));
  }

  function handleSelect(index: number) {
    const next = variants[index];
    if (!next) return;
    setSelectedIndex(index);
    if (next.linkedPhotoKey && typeof document !== 'undefined') {
      document.dispatchEvent(
        new CustomEvent('pyc:variant-photo', {
          bubbles: true,
          detail: { productId, photoKey: next.linkedPhotoKey },
        }),
      );
    }
  }

  const buttonLabel =
    effectiveDropState === 'live' && liveVariant?.state === 'held'
      ? pl.dropStates.soldOut.heldCta
      : effectiveDropState === 'live' && liveVariant?.state === 'sold_out'
        ? pl.dropStates.soldOut.cta
        : getActionLabel(effectiveDropState, effectiveOnlyHeld);

  return (
    <div class="space-y-4" data-variant-selector={productId}>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2.5">
          <p
            class="tabular-nums text-[var(--text-xl)] font-bold text-[var(--text-primary)]"
            data-variant-price
          >
            {formatPln(displayPriceMinor)}
          </p>
          {liveVariant && (
            <StockBadge state={liveVariant.state} remainingExact={liveVariant.remainingExact} />
          )}
        </div>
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
            const liveOptionPrice =
              (live ? liveSnapshot?.variants[variant.id]?.priceMinor : undefined) ??
              variant.priceMinor;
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
                  {formatPln(liveOptionPrice)}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {directContactMode && canAddToCart ? (
        <div class="space-y-2">
          <button
            type="button"
            onClick={openDirectOrder}
            data-direct-contact-cta
            class="btn-press inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-full border border-transparent bg-[var(--bg-ink)] px-5 py-2.5 text-center text-sm font-semibold text-[var(--text-on-ink)] shadow-[var(--shadow-ink)]"
          >
            {pl.directContact.cta}
          </button>
          <p class="text-xs leading-relaxed text-[var(--text-secondary)]">
            {pl.directContact.hintPrefix}{' '}
            <a
              href={directMailtoHref}
              data-direct-order-mailto
              class="font-medium text-[var(--accent)] underline underline-offset-4"
            >
              {contactEmail}
            </a>
            {pl.directContact.hintSuffix}
          </p>
        </div>
      ) : (
        <AddToCart
          variantId={selected.id}
          variantLabel={selected.label}
          productTitle={productTitle}
          maxPerOrder={liveVariant?.maxPerOrder ?? selected.maxPerOrder}
          maxItemsPerOrder={maxItemsPerOrder}
          disabled={!canAddToCart}
          buttonLabel={buttonLabel}
        />
      )}
    </div>
  );
}
