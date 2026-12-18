import { describe, expect, it } from 'vitest';
import {
  computeEdgeCacheMaxAge,
  formatWarsawDateTime,
  getDropState,
  selectCurrentDrop,
} from '../../src/lib/domain/drop-state';
import { formatPln, formatPlnFrom } from '../../src/lib/domain/money';

const baseDrop = {
  opensAt: '2026-12-20T17:00:00Z',
  closesAt: '2026-12-27T21:00:00Z',
  salesEnabled: true,
  isArchived: false,
};

const opensMs = Date.parse(baseDrop.opensAt);
const closesMs = Date.parse(baseDrop.closesAt);

describe('getDropState (SPEC.md §3.5)', () => {
  it('returns none when no drop is provided', () => {
    expect(getDropState(null, opensMs, { available: 0, reserved: 0 })).toEqual({
      state: 'none',
      onlyHeld: false,
    });
  });

  it('returns closed when drop is archived even before opensAt', () => {
    expect(
      getDropState({ ...baseDrop, isArchived: true }, opensMs - 10_000, {
        available: 5,
        reserved: 0,
      }),
    ).toEqual({ state: 'closed', onlyHeld: false });
  });

  it('returns upcoming strictly before opensAt', () => {
    expect(getDropState(baseDrop, opensMs - 1, { available: 5, reserved: 0 })).toEqual({
      state: 'upcoming',
      onlyHeld: false,
    });
  });

  it('returns live at exact opensAt when sales enabled and stock remains', () => {
    expect(getDropState(baseDrop, opensMs, { available: 1, reserved: 0 })).toEqual({
      state: 'live',
      onlyHeld: false,
    });
  });

  it('returns live when closesAt is null and stock remains', () => {
    expect(
      getDropState({ ...baseDrop, closesAt: null }, closesMs + 86_400_000, {
        available: 3,
        reserved: 0,
      }),
    ).toEqual({ state: 'live', onlyHeld: false });
  });

  it('returns paused when inside window with salesEnabled=false', () => {
    expect(
      getDropState({ ...baseDrop, salesEnabled: false }, opensMs + 1000, {
        available: 4,
        reserved: 1,
      }),
    ).toEqual({ state: 'paused', onlyHeld: false });
  });

  it('distinguishes sold_out with onlyHeld=true vs onlyHeld=false', () => {
    expect(getDropState(baseDrop, opensMs + 1000, { available: 0, reserved: 2 })).toEqual({
      state: 'sold_out',
      onlyHeld: true,
    });
    expect(getDropState(baseDrop, opensMs + 1000, { available: 0, reserved: 0 })).toEqual({
      state: 'sold_out',
      onlyHeld: false,
    });
  });

  it('returns closed at exact closesAt boundary and later', () => {
    expect(getDropState(baseDrop, closesMs, { available: 3, reserved: 0 })).toEqual({
      state: 'closed',
      onlyHeld: false,
    });
    expect(getDropState(baseDrop, closesMs + 1000, { available: 3, reserved: 0 })).toEqual({
      state: 'closed',
      onlyHeld: false,
    });
  });
});

describe('money and Warsaw time formatting', () => {
  it('formats integer grosz amounts in Polish PLN format', () => {
    const formatted = formatPln(4900);
    expect(formatted).toContain('49,00');
    expect(formatted).toContain('zł');
    expect(formatPlnFrom(4900, 4900)).toBe(formatted);
    expect(formatPlnFrom(4500, 7900)).toContain('od ');
    expect(formatPlnFrom(4500, 7900)).toContain('45,00');
  });

  it('returns closed immediately when closedEarlyAt has passed', () => {
    const earlyCloseMs = opensMs + 60_000;
    expect(
      getDropState({ ...baseDrop, closedEarlyAt: earlyCloseMs }, earlyCloseMs - 1, {
        available: 3,
        reserved: 0,
      }),
    ).toEqual({ state: 'live', onlyHeld: false });
    expect(
      getDropState({ ...baseDrop, closedEarlyAt: earlyCloseMs }, earlyCloseMs, {
        available: 3,
        reserved: 0,
      }),
    ).toEqual({ state: 'closed', onlyHeld: false });
  });

  it('selects live drop over upcoming and upcoming over closed', () => {
    const closedDrop = {
      id: 'old',
      opensAt: '2026-10-01T10:00:00Z',
      closesAt: '2026-10-05T10:00:00Z',
      isArchived: true,
    };
    const liveDrop = {
      id: 'live',
      opensAt: '2026-12-20T17:00:00Z',
      closesAt: '2026-12-27T21:00:00Z',
      isArchived: false,
    };
    const futureDrop = {
      id: 'future',
      opensAt: '2027-01-10T17:00:00Z',
      closesAt: '2027-01-17T21:00:00Z',
      isArchived: false,
    };

    expect(selectCurrentDrop([closedDrop, futureDrop, liveDrop], opensMs + 1000)?.id).toBe('live');
    expect(selectCurrentDrop([closedDrop, futureDrop], opensMs - 1000)?.id).toBe('future');
    expect(selectCurrentDrop([closedDrop], opensMs)?.id).toBe('old');
    expect(selectCurrentDrop([], opensMs)).toBeNull();
  });

  it('clamps edge cache TTL near opensAt and closesAt boundaries', () => {
    expect(computeEdgeCacheMaxAge(baseDrop, opensMs - 30_000, 5)).toBe(5);
    expect(computeEdgeCacheMaxAge(baseDrop, opensMs - 3_200, 5)).toBe(3);
    expect(computeEdgeCacheMaxAge(baseDrop, opensMs - 500, 5)).toBe(0);
    expect(computeEdgeCacheMaxAge(baseDrop, closesMs - 2_400, 5)).toBe(2);
    expect(computeEdgeCacheMaxAge(null, opensMs, 5)).toBe(5);
  });

  it('formats UTC timestamp across Europe/Warsaw spring and autumn DST transitions', () => {
    // Winter CET (UTC+1): 2026-12-20T17:00Z -> 18:00
    const winter = formatWarsawDateTime('2026-12-20T17:00:00Z');
    expect(winter).toContain('20');
    expect(winter).toContain('18:00');

    // Spring forward 2026-03-29: 00:30Z -> 01:30 CET, 01:30Z -> 03:30 CEST
    expect(formatWarsawDateTime('2026-03-29T00:30:00Z')).toContain('01:30');
    expect(formatWarsawDateTime('2026-03-29T01:30:00Z')).toContain('03:30');

    // Fall back 2026-10-25: 00:30Z -> 02:30 CEST, 01:30Z -> 02:30 CET
    expect(formatWarsawDateTime('2026-10-25T00:30:00Z')).toContain('02:30');
    expect(formatWarsawDateTime('2026-10-25T01:30:00Z')).toContain('02:30');
  });
});
