import { useEffect, useRef, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import type { StaticDisplayCatalog } from '../../lib/cms/queries';
import {
  getCartSnapshot,
  pruneCartWithCatalog,
  removeFromCart,
  setCartItemQty,
  subscribeCart,
  type CartSnapshot,
} from '../../lib/client/cart-store';
import {
  refreshLiveDrop,
  subscribeLiveDrop,
  type LiveDropSnapshot,
} from '../../lib/client/live-drop-store';
import {
  getTurnstileSiteKey,
  loadTurnstileScript,
  TEST_TURNSTILE_CLIENT_TOKEN,
} from '../../lib/client/turnstile';
import { formatPln } from '../../lib/domain/money';

interface Props {
  onClose: () => void;
  isOpen: boolean;
}

interface AvailabilityDetail {
  variantId: string;
  state: string;
  remainingExact: number | null;
}

interface RecoveryBanner {
  kind: 'price_changed' | 'insufficient_stock' | 'error';
  message: string;
  availability?: AvailabilityDetail[];
}

let cachedCatalog: StaticDisplayCatalog | null = null;
let catalogPromise: Promise<StaticDisplayCatalog | null> | null = null;

function loadDisplayCatalog(): Promise<StaticDisplayCatalog | null> {
  if (cachedCatalog) return Promise.resolve(cachedCatalog);
  if (catalogPromise) return catalogPromise;
  catalogPromise = fetch('/catalog.json', { headers: { Accept: 'application/json' } })
    .then(async (res) => {
      if (!res.ok) return null;
      cachedCatalog = (await res.json()) as StaticDisplayCatalog;
      return cachedCatalog;
    })
    .catch(() => null)
    .finally(() => {
      catalogPromise = null;
    });
  return catalogPromise;
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `res-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export default function CartDrawerBody({ onClose, isOpen }: Props) {
  const [cart, setCart] = useState<CartSnapshot>(() => getCartSnapshot());
  const [catalog, setCatalog] = useState<StaticDisplayCatalog | null>(() => cachedCatalog);
  const [liveDrop, setLiveDrop] = useState<LiveDropSnapshot | null>(null);
  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  const [announcement, setAnnouncement] = useState('');
  const [banner, setBanner] = useState<RecoveryBanner | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string>(() =>
    getTurnstileSiteKey() ? '' : TEST_TURNSTILE_CLIENT_TOKEN,
  );

  const turnstileRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const idempotencyKeyRef = useRef<string>(makeIdempotencyKey());
  const lastCartKeyRef = useRef<string>('');

  useEffect(() => {
    return subscribeCart((next) => {
      setCart(next);
      if (next.lastAnnouncement) {
        setAnnouncement(next.lastAnnouncement);
      }
      const key = next.items.map((i) => `${i.variantId}:${i.qty}`).join('|');
      if (lastCartKeyRef.current && lastCartKeyRef.current !== key) {
        idempotencyKeyRef.current = makeIdempotencyKey();
      }
      lastCartKeyRef.current = key;
    });
  }, []);

  useEffect(() => {
    return subscribeLiveDrop((next) => setLiveDrop(next));
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void loadDisplayCatalog().then((loaded) => {
      if (cancelled || !loaded) return;
      setCatalog(loaded);
      const pruned = pruneCartWithCatalog(loaded);
      if (pruned > 0) {
        setAnnouncement(pl.cart.prunedNotice);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    const siteKey = getTurnstileSiteKey();
    if (!isOpen || !siteKey) return;
    let active = true;
    void loadTurnstileScript().then((api) => {
      if (!active || !api || !turnstileRef.current || widgetIdRef.current) return;
      widgetIdRef.current = api.render(turnstileRef.current, {
        sitekey: siteKey,
        appearance: 'interaction-only',
        callback: (token) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
        'error-callback': () => setTurnstileToken(''),
      });
    });
    return () => {
      active = false;
    };
  }, [isOpen]);

  function resolveUnitPriceMinor(variantId: string): number {
    if (priceOverrides[variantId] !== undefined) {
      return priceOverrides[variantId];
    }
    const livePrice = liveDrop?.variants[variantId]?.priceMinor;
    if (livePrice !== undefined) {
      return livePrice;
    }
    return catalog?.variants[variantId]?.priceMinor ?? 0;
  }

  const maxItemsPerOrder =
    liveDrop?.drop?.maxItemsPerOrder ?? catalog?.drop?.maxItemsPerOrder ?? 20;

  const subtotalMinor = cart.items.reduce(
    (sum, item) => sum + resolveUnitPriceMinor(item.variantId) * item.qty,
    0,
  );

  async function handleReserve() {
    if (cart.items.length === 0 || submitting) return;
    setSubmitting(true);
    setBanner(null);

    const siteKey = getTurnstileSiteKey();
    const token = siteKey ? turnstileToken : TEST_TURNSTILE_CLIENT_TOKEN;
    if (siteKey && !token) {
      setSubmitting(false);
      setBanner({ kind: 'error', message: pl.cart.errors.botCheckFailed });
      return;
    }

    try {
      const response = await fetch('/api/v1/reservations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Idempotency-Key': idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          items: cart.items.map(({ variantId, qty }) => ({ variantId, qty })),
          ...(subtotalMinor > 0 ? { expectedTotalMinor: subtotalMinor } : {}),
          turnstileToken: token,
        }),
      });

      const payload = (await response.json()) as {
        error?: {
          code?: string;
          message?: string;
          details?: {
            items?: Array<{ variantId: string; unitPriceMinor: number }>;
            availability?: AvailabilityDetail[];
          };
        };
      };

      if (response.ok) {
        window.location.assign('/kasa');
        return;
      }

      const code = payload.error?.code;
      if (code === 'PRICE_CHANGED') {
        const nextOverrides: Record<string, number> = {};
        for (const item of payload.error?.details?.items ?? []) {
          nextOverrides[item.variantId] = item.unitPriceMinor;
        }
        setPriceOverrides(nextOverrides);
        idempotencyKeyRef.current = makeIdempotencyKey();
        setBanner({
          kind: 'price_changed',
          message: pl.cart.errors.priceChanged,
        });
        setAnnouncement(pl.cart.errors.priceChanged);
        return;
      }

      if (code === 'INSUFFICIENT_STOCK') {
        void refreshLiveDrop();
        setBanner({
          kind: 'insufficient_stock',
          message: pl.cart.errors.insufficientStock,
          availability: payload.error?.details?.availability,
        });
        setAnnouncement(pl.cart.errors.insufficientStock);
        return;
      }

      if (code === 'DROP_NOT_LIVE') {
        setBanner({ kind: 'error', message: pl.cart.errors.dropNotLive });
        setAnnouncement(pl.cart.errors.dropNotLive);
        return;
      }

      if (code === 'RATE_LIMITED') {
        setBanner({ kind: 'error', message: pl.cart.errors.rateLimited });
        setAnnouncement(pl.cart.errors.rateLimited);
        return;
      }

      if (code === 'BOT_CHECK_FAILED') {
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.reset(widgetIdRef.current);
          setTurnstileToken('');
        }
        setBanner({ kind: 'error', message: pl.cart.errors.botCheckFailed });
        setAnnouncement(pl.cart.errors.botCheckFailed);
        return;
      }

      const msg = payload.error?.message ?? pl.cart.errors.generic;
      setBanner({ kind: 'error', message: msg });
      setAnnouncement(msg);
    } catch {
      setBanner({ kind: 'error', message: pl.cart.errors.network });
      setAnnouncement(pl.cart.errors.network);
    } finally {
      setSubmitting(false);
    }
  }

  function handleQtyChange(variantId: string, nextQty: number, title: string, maxPerOrder: number) {
    const ok = setCartItemQty(variantId, nextQty, {
      maxPerOrder,
      maxItemsPerOrder,
      announcement: `${pl.cart.updatedPrefix} ${title} (${Math.max(0, nextQty)} szt.)`,
    });
    if (!ok) {
      setAnnouncement(
        nextQty > maxPerOrder
          ? pl.cart.maxPerOrderReached
          : `${pl.cart.maxItemsReachedPrefix} ${maxItemsPerOrder}.`,
      );
    }
  }

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div aria-live="polite" class="sr-only" data-cart-live>
        {announcement}
      </div>

      <div class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {banner && (
          <div
            role="alert"
            data-cart-banner={banner.kind}
            class={[
              'space-y-2 rounded-[var(--radius-sm)] border px-3.5 py-3 text-sm',
              banner.kind === 'price_changed'
                ? 'border-[var(--status-warn-text)]/30 bg-[var(--status-warn-bg)] text-[var(--status-warn-text)]'
                : 'border-[var(--status-danger-text)]/30 bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]',
            ].join(' ')}
          >
            <p class="font-medium">{banner.message}</p>
            {banner.availability && banner.availability.length > 0 && (
              <ul class="m-0 list-disc space-y-1 pl-4 text-xs">
                {banner.availability.map((entry) => {
                  const label = catalog?.variants[entry.variantId]?.productTitle ?? entry.variantId;
                  const text =
                    entry.state === 'held'
                      ? pl.cart.errors.heldBadge
                      : entry.state === 'sold_out'
                        ? pl.cart.errors.soldOutBadge
                        : entry.remainingExact !== null
                          ? `${pl.cart.errors.fewLeftPrefix} ${entry.remainingExact} szt.`
                          : pl.stockBadges.inStock;
                  return (
                    <li key={entry.variantId}>
                      {label}: {text}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {cart.items.length === 0 ? (
          <div class="space-y-4 py-8 text-center" data-cart-empty>
            <p class="text-[var(--text-lg)] font-semibold text-[var(--text-primary)]">
              {pl.cart.emptyHeading}
            </p>
            <p class="text-sm text-[var(--text-secondary)]">{pl.cart.emptyBody}</p>
            <button
              type="button"
              onClick={onClose}
              class="btn-press inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-semibold text-[var(--text-primary)]"
            >
              {pl.cart.backToDrop}
            </button>
          </div>
        ) : (
          <ul class="m-0 list-none space-y-3 p-0" data-cart-items>
            {cart.items.map((item) => {
              const meta = catalog?.variants[item.variantId];
              const unitPrice = resolveUnitPriceMinor(item.variantId);
              const maxPerOrder =
                liveDrop?.variants[item.variantId]?.maxPerOrder ?? meta?.maxPerOrder ?? 10;
              const title = meta?.productTitle ?? item.variantId;

              return (
                <li
                  key={item.variantId}
                  data-cart-item={item.variantId}
                  class="flex gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
                >
                  {meta?.thumbUrl && (
                    <img
                      src={meta.thumbUrl}
                      alt={meta.thumbAlt}
                      width="64"
                      height="80"
                      class="h-20 w-16 shrink-0 rounded-[var(--radius-sm)] object-cover"
                    />
                  )}
                  <div class="flex min-w-0 flex-1 flex-col justify-between gap-2">
                    <div class="flex items-start justify-between gap-2">
                      <div class="min-w-0">
                        <p class="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {title}
                        </p>
                        {meta?.label && (
                          <p class="text-xs text-[var(--text-secondary)]">{meta.label}</p>
                        )}
                      </div>
                      <p class="tabular-nums shrink-0 text-sm font-bold text-[var(--text-primary)]">
                        {unitPrice > 0 ? formatPln(unitPrice * item.qty) : '—'}
                      </p>
                    </div>

                    <div class="flex items-center justify-between gap-2">
                      <div
                        class="inline-flex items-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)]"
                        role="group"
                        aria-label={`${pl.cart.qtyLabel}: ${title}`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            handleQtyChange(item.variantId, item.qty - 1, title, maxPerOrder)
                          }
                          aria-label={`${pl.cart.decreaseQty}: ${title}`}
                          class="btn-press inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-l-full text-sm font-bold text-[var(--text-primary)]"
                        >
                          −
                        </button>
                        <span
                          class="tabular-nums min-w-[1.5rem] text-center text-xs font-semibold text-[var(--text-primary)]"
                          data-cart-item-qty
                        >
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleQtyChange(item.variantId, item.qty + 1, title, maxPerOrder)
                          }
                          disabled={item.qty >= maxPerOrder}
                          aria-label={`${pl.cart.increaseQty}: ${title}`}
                          class="btn-press inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-r-full text-sm font-bold text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          removeFromCart(item.variantId, `${pl.cart.removedPrefix} ${title}`)
                        }
                        aria-label={`${pl.cart.removeItem}: ${title}`}
                        data-cart-remove={item.variantId}
                        class="btn-press inline-flex min-h-[44px] cursor-pointer items-center rounded-full px-3 text-xs font-medium text-[var(--text-secondary)] underline underline-offset-4"
                      >
                        {pl.cart.removeItem}
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {getTurnstileSiteKey() && <div ref={turnstileRef} class="pt-1" />}
      </div>

      {cart.items.length > 0 && (
        <div class="shrink-0 space-y-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div class="flex items-baseline justify-between gap-2">
            <span class="text-sm font-medium text-[var(--text-secondary)]">
              {pl.cart.subtotalLabel}
            </span>
            <span
              class="tabular-nums text-[var(--text-lg)] font-bold text-[var(--text-primary)]"
              data-cart-subtotal
            >
              {subtotalMinor > 0 ? formatPln(subtotalMinor) : '—'}
            </span>
          </div>
          <p class="text-xs text-[var(--text-muted)]">
            {pl.cart.shippingNote} {pl.cart.holdNote}
          </p>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleReserve()}
            data-cart-checkout-btn
            class="btn-press inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-full border border-transparent bg-[var(--bg-ink)] px-5 py-3 text-sm font-semibold text-[var(--text-on-ink)] shadow-[var(--shadow-ink)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? pl.cart.reserving
              : banner?.kind === 'price_changed'
                ? pl.cart.confirmNewPrice
                : pl.cart.checkoutCta}
          </button>
        </div>
      )}
    </div>
  );
}
