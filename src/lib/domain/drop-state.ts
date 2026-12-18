export type DropState = 'none' | 'upcoming' | 'live' | 'paused' | 'sold_out' | 'closed';

export interface DropStateInput {
  opensAt: string | number;
  closesAt: string | number | null;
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
  const closesAtMs = drop.closesAt === null ? null : toEpochMs(drop.closesAt);

  if (nowMs < opensAtMs) {
    return { state: 'upcoming', onlyHeld: false };
  }

  if (closesAtMs !== null && nowMs >= closesAtMs) {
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
 * Formats an ISO timestamp or UTC epoch ms in Europe/Warsaw time using Polish locale.
 */
export function formatWarsawDateTime(isoOrMs: string | number): string {
  return warsawDateTimeFormatter.format(new Date(toEpochMs(isoOrMs)));
}
