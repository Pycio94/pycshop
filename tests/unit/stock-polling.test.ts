import { afterEach, describe, expect, it } from 'vitest';
import { computeNextPollDelayMs } from '../../src/lib/client/live-drop-store';
import {
  formatCountdownParts,
  getClockOffsetMs,
  resetServerClock,
  updateServerClock,
} from '../../src/lib/client/server-clock';
import { classifyVariantStock } from '../../src/lib/domain/stock';

afterEach(() => {
  resetServerClock();
});

describe('classifyVariantStock (SPEC.md §3.6)', () => {
  it('hides exact count when available > 3', () => {
    expect(
      classifyVariantStock({
        editionSize: 10,
        stockAdjustment: 0,
        sold: 2,
        reserved: 4,
        isActive: true,
      }),
    ).toEqual({ state: 'in_stock', available: 4, remainingExact: null });
  });

  it('exposes exact remaining count when 1..3 remain', () => {
    expect(
      classifyVariantStock({
        editionSize: 5,
        stockAdjustment: 0,
        sold: 2,
        reserved: 0,
        isActive: true,
      }),
    ).toEqual({ state: 'low', available: 3, remainingExact: 3 });

    expect(
      classifyVariantStock({
        editionSize: 5,
        stockAdjustment: -1,
        sold: 3,
        reserved: 0,
        isActive: true,
      }),
    ).toEqual({ state: 'low', available: 1, remainingExact: 1 });
  });

  it('distinguishes held vs sold_out vs inactive variants', () => {
    expect(
      classifyVariantStock({
        editionSize: 4,
        stockAdjustment: 0,
        sold: 2,
        reserved: 2,
        isActive: true,
      }),
    ).toEqual({ state: 'held', available: 0, remainingExact: null });

    expect(
      classifyVariantStock({
        editionSize: 4,
        stockAdjustment: 0,
        sold: 4,
        reserved: 0,
        isActive: true,
      }),
    ).toEqual({ state: 'sold_out', available: 0, remainingExact: null });

    expect(
      classifyVariantStock({
        editionSize: 4,
        stockAdjustment: 0,
        sold: 0,
        reserved: 0,
        isActive: false,
      }),
    ).toEqual({ state: 'sold_out', available: 0, remainingExact: null });
  });
});

describe('server-clock and polling schedule', () => {
  it('computes midpoint clock offset and splits countdown parts', () => {
    // Request took 100ms (1000..1100 -> midpoint 1050); server said 6050 -> offset +5000ms
    expect(updateServerClock(6050, 1000, 1100)).toBe(5000);
    expect(getClockOffsetMs()).toBe(5000);

    expect(formatCountdownParts(90_061_000)).toEqual({
      days: 1,
      hours: 1,
      minutes: 1,
      seconds: 1,
      totalMs: 90_061_000,
    });
    expect(formatCountdownParts(-5000).totalMs).toBe(0);
  });

  it('polls every 15s ± 20% while live/held/paused and stops on sold_out/closed/none', () => {
    expect(
      computeNextPollDelayMs({
        state: 'live',
        onlyHeld: false,
        opensAtMs: 0,
        nowMs: 1000,
        random: 0,
      }),
    ).toBe(12_000);
    expect(
      computeNextPollDelayMs({
        state: 'live',
        onlyHeld: false,
        opensAtMs: 0,
        nowMs: 1000,
        random: 1,
      }),
    ).toBe(18_000);
    expect(
      computeNextPollDelayMs({
        state: 'sold_out',
        onlyHeld: true,
        opensAtMs: 0,
        nowMs: 1000,
        random: 0.5,
      }),
    ).toBe(15_000);
    expect(
      computeNextPollDelayMs({ state: 'sold_out', onlyHeld: false, opensAtMs: 0, nowMs: 1000 }),
    ).toBeNull();
    expect(
      computeNextPollDelayMs({ state: 'closed', onlyHeld: false, opensAtMs: 0, nowMs: 1000 }),
    ).toBeNull();
    expect(
      computeNextPollDelayMs({ state: 'none', onlyHeld: false, opensAtMs: null, nowMs: 1000 }),
    ).toBeNull();

    // Wakes right after opensAt when upcoming
    expect(
      computeNextPollDelayMs({
        state: 'upcoming',
        onlyHeld: false,
        opensAtMs: 5000,
        nowMs: 3000,
      }),
    ).toBe(2120);
  });
});
