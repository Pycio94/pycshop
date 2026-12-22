import type { DropState } from '../domain/drop-state';
import type { PublicVariantStock } from '../domain/stock';
import type { DropApiPayload, StockApiPayload } from '../http/drop-queries';
import { getServerNowMs, updateServerClock } from './server-clock';

export interface LiveDropSnapshot {
  loaded: boolean;
  serverNow: number | null;
  state: DropState | null;
  onlyHeld: boolean;
  drop: DropApiPayload['drop'];
  variants: Record<string, PublicVariantStock>;
}

type Listener = (snapshot: LiveDropSnapshot) => void;

const BASE_POLL_MS = 15_000;
const JITTER_RATIO = 0.2;
const MAX_UPCOMING_SLEEP_MS = 60_000;

/**
 * Computes the next polling delay in ms per SPEC.md §2.11:
 * - `live` / `sold_out (onlyHeld)` / `paused`: 15 s ± 20% jitter
 * - `upcoming`: wake right after `opensAt` (capped at 60 s so long waits stay light)
 * - `none` / `closed` / `sold_out (!onlyHeld)`: `null` (stop polling)
 */
export function computeNextPollDelayMs(input: {
  state: DropState;
  onlyHeld: boolean;
  opensAtMs: number | null;
  nowMs: number;
  random?: number;
}): number | null {
  const { state, onlyHeld, opensAtMs, nowMs, random = Math.random() } = input;

  if (state === 'none' || state === 'closed') {
    return null;
  }

  if (state === 'sold_out' && !onlyHeld) {
    return null;
  }

  if (state === 'upcoming') {
    if (opensAtMs === null) return MAX_UPCOMING_SLEEP_MS;
    const msUntilOpen = opensAtMs - nowMs;
    if (msUntilOpen <= 0) return 250;
    return Math.min(MAX_UPCOMING_SLEEP_MS, Math.max(50, msUntilOpen + 120));
  }

  const jitterOffset = (random * 2 - 1) * JITTER_RATIO;
  return Math.round(BASE_POLL_MS * (1 + jitterOffset));
}

let snapshot: LiveDropSnapshot = {
  loaded: false,
  serverNow: null,
  state: null,
  onlyHeld: false,
  drop: null,
  variants: {},
};

const listeners = new Set<Listener>();
let pollTimer: number | null = null;
let inFlight = false;
let visibilityBound = false;

function clearPollTimer(): void {
  if (pollTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function notify(): void {
  for (const listener of listeners) {
    listener(snapshot);
  }
}

function scheduleNextPoll(): void {
  clearPollTimer();
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (listeners.size === 0 || document.visibilityState !== 'visible') return;
  if (!snapshot.state) return;

  const delayMs = computeNextPollDelayMs({
    state: snapshot.state,
    onlyHeld: snapshot.onlyHeld,
    opensAtMs: snapshot.drop?.opensAt ?? null,
    nowMs: getServerNowMs(),
  });

  if (delayMs === null) return;
  pollTimer = window.setTimeout(() => {
    void refreshLiveDrop();
  }, delayMs);
}

function handleVisibilityChange(): void {
  if (typeof document === 'undefined') return;
  if (document.visibilityState === 'visible') {
    if (listeners.size > 0 && snapshot.state !== 'none' && snapshot.state !== 'closed') {
      if (!(snapshot.state === 'sold_out' && !snapshot.onlyHeld)) {
        void refreshLiveDrop();
      }
    }
  } else {
    clearPollTimer();
  }
}

function ensureVisibilityListener(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', handleVisibilityChange);
}

export function getLiveDropSnapshot(): LiveDropSnapshot {
  return snapshot;
}

/**
 * Fetches `/api/v1/drop` and `/api/v1/stock` once, updates server-clock offset, and schedules next poll.
 */
export async function refreshLiveDrop(): Promise<LiveDropSnapshot> {
  if (typeof fetch !== 'function' || inFlight) {
    return snapshot;
  }

  inFlight = true;
  clearPollTimer();
  const startedAt = Date.now();

  try {
    const [dropRes, stockRes] = await Promise.all([
      fetch('/api/v1/drop', { cache: 'no-store', headers: { Accept: 'application/json' } }),
      fetch('/api/v1/stock', { cache: 'no-store', headers: { Accept: 'application/json' } }),
    ]);

    const receivedAt = Date.now();

    if (dropRes.ok) {
      const dropData = (await dropRes.json()) as DropApiPayload;
      updateServerClock(dropData.serverNow, startedAt, receivedAt);

      let variants: Record<string, PublicVariantStock> = snapshot.variants;
      if (stockRes.ok) {
        const stockData = (await stockRes.json()) as StockApiPayload;
        variants = stockData.variants ?? {};
      }

      snapshot = {
        loaded: true,
        serverNow: dropData.serverNow,
        state: dropData.state,
        onlyHeld: dropData.onlyHeld,
        drop: dropData.drop,
        variants,
      };
      notify();
    }
  } catch {
    // Keep existing static/previous state on transient network failure.
  } finally {
    inFlight = false;
    scheduleNextPoll();
  }

  return snapshot;
}

/**
 * Subscribes a Preact island to the single shared live drop/stock poller.
 */
export function subscribeLiveDrop(listener: Listener): () => void {
  listeners.add(listener);
  ensureVisibilityListener();

  if (snapshot.loaded) {
    listener(snapshot);
  } else if (!inFlight) {
    void refreshLiveDrop();
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearPollTimer();
    }
  };
}
