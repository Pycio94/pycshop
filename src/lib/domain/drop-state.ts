export type DropState = 'none' | 'upcoming' | 'live' | 'paused' | 'sold_out' | 'closed';

export interface DropStateInput {
  opensAt: string | number;
  closesAt: string | number | null;
  closedEarlyAt?: string | number | null;
  salesEnabled?: boolean;
  isArchived?: boolean;
}

export interface DropAvailabilitySummary {
  available: number;
  reserved: number;
}

export interface DropStateResult {
  state: DropState;
  onlyHeld: boolean;
}

const warsawDateTimeFormatter = new Intl.DateTimeFormat('pl-PL', {
  timeZone: 'Europe/Warsaw',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
});

function toEpochMs(value: string | number): number {
  return typeof value === 'number' ? value : Date.parse(value);
}

function getEffectiveCloseMs(drop: DropStateInput): number | null {
  const closesAtMs = drop.closesAt === null ? null : toEpochMs(drop.closesAt);
  const closedEarlyMs =
    drop.closedEarlyAt === null || drop.closedEarlyAt === undefined
      ? null
      : toEpochMs(drop.closedEarlyAt);

  if (closesAtMs !== null && closedEarlyMs !== null) {
    return Math.min(closesAtMs, closedEarlyMs);
  }
  return closedEarlyMs ?? closesAtMs;
}

/**
 * Pure drop state machine (SPEC.md §3.5). Never stored in DB; always derived from server/build clock.
 */
export function getDropState(
  drop: DropStateInput | null,
  nowMs: number,
  availability: DropAvailabilitySummary,
): DropStateResult {
  if (!drop) {
    return { state: 'none', onlyHeld: false };
  }

  if (drop.isArchived) {
    return { state: 'closed', onlyHeld: false };
  }

  const opensAtMs = toEpochMs(drop.opensAt);
  const effectiveCloseMs = getEffectiveCloseMs(drop);

  if (
    drop.closedEarlyAt !== null &&
    drop.closedEarlyAt !== undefined &&
    nowMs >= toEpochMs(drop.closedEarlyAt)
  ) {
    return { state: 'closed', onlyHeld: false };
  }

  if (nowMs < opensAtMs) {
    return { state: 'upcoming', onlyHeld: false };
  }

  if (effectiveCloseMs !== null && nowMs >= effectiveCloseMs) {
    return { state: 'closed', onlyHeld: false };
  }

  if (drop.salesEnabled === false) {
    return { state: 'paused', onlyHeld: false };
  }

  if (availability.available <= 0) {
    return { state: 'sold_out', onlyHeld: availability.reserved > 0 };
  }

  return { state: 'live', onlyHeld: false };
}

/**
 * Selects the current drop per SPEC.md §3.5:
 * 1) active window containing nowMs, 2) nearest upcoming, 3) most recent closed/archived, 4) null.
 */
export function selectCurrentDrop<T extends DropStateInput>(drops: T[], nowMs: number): T | null {
  if (drops.length === 0) return null;

  const nonArchived = drops.filter((d) => !d.isArchived);

  const liveMatch = nonArchived.find((d) => {
    const opensAtMs = toEpochMs(d.opensAt);
    const closeMs = getEffectiveCloseMs(d);
    return opensAtMs <= nowMs && (closeMs === null || nowMs < closeMs);
  });
  if (liveMatch) return liveMatch;

  const upcoming = nonArchived
    .filter((d) => toEpochMs(d.opensAt) > nowMs)
    .sort((a, b) => toEpochMs(a.opensAt) - toEpochMs(b.opensAt));
  if (upcoming.length > 0) return upcoming[0];

  const sortedByRecent = [...drops].sort((a, b) => toEpochMs(b.opensAt) - toEpochMs(a.opensAt));
  return sortedByRecent[0] ?? null;
}

/**
 * Computes edge cache TTL in seconds clamped before `opens_at` or `closes_at` boundaries.
 * Returns `0` (`no-store`) when within 1 second of a boundary so transitions appear promptly.
 */
export function computeEdgeCacheMaxAge(
  drop: DropStateInput | null,
  nowMs: number,
  defaultTtlSec = 5,
): number {
  if (!drop || drop.isArchived) {
    return defaultTtlSec;
  }

  const opensAtMs = toEpochMs(drop.opensAt);
  if (nowMs < opensAtMs) {
    const secUntilOpen = Math.floor((opensAtMs - nowMs) / 1000);
    return Math.max(0, Math.min(defaultTtlSec, secUntilOpen));
  }

  const closeMs = getEffectiveCloseMs(drop);
  if (closeMs !== null && nowMs < closeMs) {
    const secUntilClose = Math.floor((closeMs - nowMs) / 1000);
    return Math.max(0, Math.min(defaultTtlSec, secUntilClose));
  }

  return defaultTtlSec;
}

/**
 * Formats an ISO timestamp or UTC epoch ms in Europe/Warsaw time using Polish locale.
 */
export function formatWarsawDateTime(isoOrMs: string | number): string {
  return warsawDateTimeFormatter.format(new Date(toEpochMs(isoOrMs)));
}
