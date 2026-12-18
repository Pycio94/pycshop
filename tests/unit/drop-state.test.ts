import { describe, expect, it } from 'vitest';
import { formatWarsawDateTime, getDropState } from '../../src/lib/domain/drop-state';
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

  it('formats UTC timestamp in Europe/Warsaw time', () => {
    // 2026-12-20T17:00:00Z is 18:00 CET in Warsaw
    const text = formatWarsawDateTime('2026-12-20T17:00:00Z');
    expect(text).toContain('20');
    expect(text).toContain('18:00');
  });
});
