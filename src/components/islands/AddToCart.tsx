import { useEffect, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import { addToCart, openCartDrawer } from '../../lib/client/cart-store';

interface Props {
  variantId: string;
  variantLabel: string;
  productTitle: string;
  maxPerOrder: number;
  maxItemsPerOrder?: number;
  disabled: boolean;
  buttonLabel: string;
}

export default function AddToCart({
  variantId,
  variantLabel,
  productTitle,
  maxPerOrder,
  maxItemsPerOrder,
  disabled,
  buttonLabel,
}: Props) {
  const [qty, setQty] = useState(1);
  const [feedback, setFeedback] = useState('');
  const [justAdded, setJustAdded] = useState(false);

  useEffect(() => {
    setQty(1);
    setFeedback('');
    setJustAdded(false);
  }, [variantId]);

  function handleDecrease() {
    setQty((prev) => Math.max(1, prev - 1));
  }

  function handleIncrease() {
    setQty((prev) => Math.min(maxPerOrder, prev + 1));
  }

  function handleAdd() {
    if (disabled) return;
    const itemDesc = `${productTitle} — ${variantLabel} (${qty} szt.)`;
    const result = addToCart(variantId, qty, {
      maxPerOrder,
      maxItemsPerOrder,
      announcement: `${pl.cart.addedPrefix} ${itemDesc}`,
    });

    if (!result.ok) {
      setJustAdded(false);
      if (result.reason === 'max_per_order') {
        setFeedback(pl.cart.maxPerOrderReached);
      } else if (result.reason === 'max_items_per_order' && maxItemsPerOrder) {
        setFeedback(`${pl.cart.maxItemsReachedPrefix} ${maxItemsPerOrder}.`);
      } else {
        setFeedback(pl.cart.errors.generic);
      }
      return;
    }

    setJustAdded(true);
    setFeedback(`${pl.cart.addedPrefix} ${itemDesc}.`);
  }

  const showStepper = !disabled && maxPerOrder > 1;

  return (
    <div class="space-y-2">
      <div class="flex items-stretch gap-2">
        {showStepper && (
          <div
            class="inline-flex shrink-0 items-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)]"
            role="group"
            aria-label={pl.cart.qtyLabel}
          >
            <button
              type="button"
              onClick={handleDecrease}
              disabled={qty <= 1}
              aria-label={pl.cart.decreaseQty}
              data-qty-decrease
              class="btn-press inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-l-full text-base font-bold text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              −
            </button>
            <span
              class="tabular-nums min-w-[1.75rem] text-center text-sm font-semibold text-[var(--text-primary)]"
              data-qty-value
            >
              {qty}
            </span>
            <button
              type="button"
              onClick={handleIncrease}
              disabled={qty >= maxPerOrder}
              aria-label={pl.cart.increaseQty}
              data-qty-increase
              class="btn-press inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-r-full text-base font-bold text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              +
            </button>
          </div>
        )}

        <button
          type="button"
          disabled={disabled}
          onClick={handleAdd}
          data-variant-action
          class="btn-press inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center rounded-full border border-transparent bg-[var(--bg-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] shadow-[var(--shadow-ink)] disabled:cursor-not-allowed disabled:opacity-55"
        >
          {buttonLabel}
        </button>
      </div>

      <div class="flex min-h-[1.5rem] flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" class="text-xs text-[var(--text-secondary)]" data-variant-feedback>
          {feedback}
        </p>
        {justAdded && (
          <button
            type="button"
            onClick={(event) => openCartDrawer(event.currentTarget)}
            class="btn-press inline-flex min-h-[44px] cursor-pointer items-center rounded-full px-3 text-xs font-semibold text-[var(--accent)] underline underline-offset-4"
            data-open-cart-inline
          >
            {pl.cart.openCart}
          </button>
        )}
      </div>
    </div>
  );
}
