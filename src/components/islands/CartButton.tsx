import { useEffect, useRef, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import { openCartDrawer, subscribeCart } from '../../lib/client/cart-store';

export default function CartButton() {
  const [count, setCount] = useState(0);
  const [bump, setBump] = useState(false);
  const prevCountRef = useRef(0);
  const bumpTimerRef = useRef<number | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    return subscribeCart((snapshot) => {
      const nextCount = snapshot.totalQty;
      if (nextCount > prevCountRef.current && typeof window !== 'undefined') {
        setBump(true);
        if (bumpTimerRef.current !== null) {
          window.clearTimeout(bumpTimerRef.current);
        }
        bumpTimerRef.current = window.setTimeout(() => {
          setBump(false);
          bumpTimerRef.current = null;
        }, 180);
      }
      prevCountRef.current = nextCount;
      setCount(nextCount);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (bumpTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(bumpTimerRef.current);
      }
    };
  }, []);

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => openCartDrawer(buttonRef.current)}
      aria-haspopup="dialog"
      aria-controls="pyc-cart-drawer"
      data-cart-button
      data-bump={bump ? 'true' : 'false'}
      class="btn-press pyc-cart-bump relative inline-flex h-[44px] w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-raised-sm)]"
    >
      <span class="sr-only">
        {pl.cart.buttonLabel} ({pl.cart.countPrefix}{' '}
      </span>
      <svg
        aria-hidden="true"
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
        <path d="M3 6h18" />
        <path d="M16 10a4 4 0 0 1-8 0" />
      </svg>
      <span
        data-cart-count
        class={[
          'tabular-nums absolute -top-1 -right-1 inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none',
          count > 0
            ? 'bg-[var(--accent)] text-[var(--text-on-accent)]'
            : 'bg-[var(--bg-sunken)] text-[var(--text-secondary)]',
        ].join(' ')}
      >
        {count}
      </span>
      <span class="sr-only">)</span>
    </button>
  );
}
