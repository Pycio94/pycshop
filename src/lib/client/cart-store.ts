import type { StaticDisplayCatalog } from '../cms/queries';

export const CART_STORAGE_KEY = 'cart:v1';
const CART_VERSION = 1;
const MAX_SAFE_QTY = 20;

export interface CartItem {
  variantId: string;
  qty: number;
}

export interface CartSnapshot {
  items: CartItem[];
  totalQty: number;
  lastAnnouncement: string;
}

export interface AddToCartResult {
  ok: boolean;
  reason?: 'invalid_qty' | 'max_per_order' | 'max_items_per_order';
  addedQty: number;
  totalQty: number;
}

type CartListener = (snapshot: CartSnapshot) => void;

const listeners = new Set<CartListener>();
let itemsState: CartItem[] = [];
let lastAnnouncement = '';
let hydrated = false;
let storageListenerBound = false;

/**
 * Parses and sanitizes raw `cart:v1` localStorage JSON.
 * Never trusts prices, titles, or malformed entries — extracts strictly `{ variantId, qty }`.
 */
export function parseStoredCart(raw: string | null): CartItem[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return [];
  }

  const record = parsed as { version?: unknown; items?: unknown };
  if (record.version !== CART_VERSION || !Array.isArray(record.items)) {
    return [];
  }

  const merged = new Map<string, number>();
  for (const entry of record.items) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as { variantId?: unknown; qty?: unknown };
    if (typeof item.variantId !== 'string') continue;
    const variantId = item.variantId.trim();
    if (variantId.length === 0 || variantId.length > 160) continue;
    if (typeof item.qty !== 'number' || !Number.isInteger(item.qty) || item.qty < 1) continue;

    const current = merged.get(variantId) ?? 0;
    merged.set(variantId, Math.min(MAX_SAFE_QTY, current + item.qty));
  }

  return Array.from(merged.entries()).map(([variantId, qty]) => ({ variantId, qty }));
}

/**
 * Drops unknown variants and clamps quantities to the display catalog's caps.
 * Server remains the sole authority for stock, prices, and limits.
 */
export function reconcileCartWithCatalog(
  items: readonly CartItem[],
  catalog: Pick<StaticDisplayCatalog, 'drop' | 'variants'>,
): { items: CartItem[]; prunedCount: number } {
  const maxItemsPerOrder = catalog.drop?.maxItemsPerOrder ?? MAX_SAFE_QTY;
  const reconciled: CartItem[] = [];
  let remainingTotal = maxItemsPerOrder;
  let prunedCount = 0;

  for (const item of items) {
    const meta = catalog.variants[item.variantId];
    if (!meta || remainingTotal <= 0) {
      prunedCount += 1;
      continue;
    }

    const cappedQty = Math.min(item.qty, meta.maxPerOrder, remainingTotal);
    if (cappedQty < 1) {
      prunedCount += 1;
      continue;
    }
    if (cappedQty !== item.qty) {
      prunedCount += 1;
    }

    reconciled.push({ variantId: item.variantId, qty: cappedQty });
    remainingTotal -= cappedQty;
  }

  return { items: reconciled, prunedCount };
}

function computeTotalQty(items: readonly CartItem[]): number {
  return items.reduce((sum, item) => sum + item.qty, 0);
}

function buildSnapshot(): CartSnapshot {
  return {
    items: itemsState.map((item) => ({ ...item })),
    totalQty: computeTotalQty(itemsState),
    lastAnnouncement,
  };
}

function persistToStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload = JSON.stringify({
      version: CART_VERSION,
      items: itemsState.map(({ variantId, qty }) => ({ variantId, qty })),
    });
    window.localStorage.setItem(CART_STORAGE_KEY, payload);
  } catch {
    // Ignore storage quota/privacy mode failures.
  }
}

function notify(): void {
  const snap = buildSnapshot();
  for (const listener of listeners) {
    listener(snap);
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== CART_STORAGE_KEY) return;
  itemsState = parseStoredCart(event.newValue);
  notify();
}

function bindStorageListener(): void {
  if (storageListenerBound || typeof window === 'undefined') return;
  storageListenerBound = true;
  window.addEventListener('storage', handleStorageEvent);
}

/**
 * Loads `cart:v1` from localStorage once per page lifecycle.
 */
export function hydrateCartFromStorage(): CartSnapshot {
  if (typeof window !== 'undefined' && window.localStorage) {
    bindStorageListener();
    try {
      itemsState = parseStoredCart(window.localStorage.getItem(CART_STORAGE_KEY));
    } catch {
      itemsState = [];
    }
    hydrated = true;
  }
  return buildSnapshot();
}

export function getCartSnapshot(): CartSnapshot {
  if (!hydrated && typeof window !== 'undefined') {
    return hydrateCartFromStorage();
  }
  return buildSnapshot();
}

export function subscribeCart(listener: CartListener): () => void {
  listeners.add(listener);
  if (!hydrated && typeof window !== 'undefined') {
    hydrateCartFromStorage();
  }
  listener(buildSnapshot());
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Adds a variant quantity to the local cart without making a server call or creating a hold.
 */
export function addToCart(
  variantId: string,
  qty: number,
  options: { maxPerOrder?: number; maxItemsPerOrder?: number; announcement?: string } = {},
): AddToCartResult {
  if (!hydrated && typeof window !== 'undefined') {
    hydrateCartFromStorage();
  }

  const normalizedId = variantId.trim();
  if (!normalizedId || !Number.isInteger(qty) || qty < 1) {
    return { ok: false, reason: 'invalid_qty', addedQty: 0, totalQty: computeTotalQty(itemsState) };
  }

  const maxPerOrder = options.maxPerOrder ?? MAX_SAFE_QTY;
  const maxItemsPerOrder = options.maxItemsPerOrder ?? MAX_SAFE_QTY;
  const existing = itemsState.find((item) => item.variantId === normalizedId);
  const currentQty = existing?.qty ?? 0;
  const currentTotal = computeTotalQty(itemsState);

  if (currentQty + qty > maxPerOrder) {
    return { ok: false, reason: 'max_per_order', addedQty: 0, totalQty: currentTotal };
  }
  if (currentTotal + qty > maxItemsPerOrder) {
    return { ok: false, reason: 'max_items_per_order', addedQty: 0, totalQty: currentTotal };
  }

  if (existing) {
    itemsState = itemsState.map((item) =>
      item.variantId === normalizedId ? { ...item, qty: item.qty + qty } : item,
    );
  } else {
    itemsState = [...itemsState, { variantId: normalizedId, qty }];
  }

  if (options.announcement !== undefined) {
    lastAnnouncement = options.announcement;
  }

  persistToStorage();
  notify();

  return { ok: true, addedQty: qty, totalQty: computeTotalQty(itemsState) };
}

/**
 * Sets an item's quantity (or removes it when `qty <= 0`).
 */
export function setCartItemQty(
  variantId: string,
  qty: number,
  options: { maxPerOrder?: number; maxItemsPerOrder?: number; announcement?: string } = {},
): boolean {
  if (!hydrated && typeof window !== 'undefined') {
    hydrateCartFromStorage();
  }

  if (!Number.isInteger(qty) || qty <= 0) {
    removeFromCart(variantId, options.announcement);
    return true;
  }

  const maxPerOrder = options.maxPerOrder ?? MAX_SAFE_QTY;
  const maxItemsPerOrder = options.maxItemsPerOrder ?? MAX_SAFE_QTY;
  const othersTotal = itemsState
    .filter((item) => item.variantId !== variantId)
    .reduce((sum, item) => sum + item.qty, 0);

  if (qty > maxPerOrder || othersTotal + qty > maxItemsPerOrder) {
    return false;
  }

  itemsState = itemsState.map((item) => (item.variantId === variantId ? { ...item, qty } : item));
  if (options.announcement !== undefined) {
    lastAnnouncement = options.announcement;
  }

  persistToStorage();
  notify();
  return true;
}

export function removeFromCart(variantId: string, announcement?: string): void {
  if (!hydrated && typeof window !== 'undefined') {
    hydrateCartFromStorage();
  }

  itemsState = itemsState.filter((item) => item.variantId !== variantId);
  if (announcement !== undefined) {
    lastAnnouncement = announcement;
  }
  persistToStorage();
  notify();
}

export function clearCart(): void {
  itemsState = [];
  lastAnnouncement = '';
  hydrated = true;
  persistToStorage();
  notify();
}

export function pruneCartWithCatalog(
  catalog: Pick<StaticDisplayCatalog, 'drop' | 'variants'>,
): number {
  if (!hydrated && typeof window !== 'undefined') {
    hydrateCartFromStorage();
  }

  const { items, prunedCount } = reconcileCartWithCatalog(itemsState, catalog);
  if (prunedCount > 0) {
    itemsState = items;
    persistToStorage();
    notify();
  }
  return prunedCount;
}

/**
 * Opens the native `<dialog>` cart drawer and tracks the element that should regain focus on close.
 */
export function openCartDrawer(opener?: HTMLElement | null): void {
  if (typeof document === 'undefined') return;
  document.dispatchEvent(
    new CustomEvent('pyc:open-cart', {
      bubbles: true,
      detail: { opener: opener ?? null },
    }),
  );
}
