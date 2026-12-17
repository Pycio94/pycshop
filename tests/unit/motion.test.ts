import { afterEach, describe, expect, it, vi } from 'vitest';
import { onReducedMotionChange, prefersReducedMotion } from '../../src/lib/motion/reduced-motion';
import { initReveal } from '../../src/lib/motion/reveal';

describe('motion utilities', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults safely when window is unavailable (SSR)', () => {
    expect(prefersReducedMotion()).toBe(false);
    const unsub = onReducedMotionChange(() => {});
    expect(() => unsub()).not.toThrow();
    const stopReveal = initReveal();
    expect(() => stopReveal()).not.toThrow();
  });

  it('reads prefers-reduced-motion and notifies subscribers on change', () => {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    vi.stubGlobal('window', {
      matchMedia: () => ({
        matches: true,
        addEventListener: (_type: string, fn: (event: MediaQueryListEvent) => void) => {
          listeners.add(fn);
        },
        removeEventListener: (_type: string, fn: (event: MediaQueryListEvent) => void) => {
          listeners.delete(fn);
        },
      }),
    });

    expect(prefersReducedMotion()).toBe(true);
    const spy = vi.fn();
    const unsub = onReducedMotionChange(spy);
    for (const fn of listeners) {
      fn({ matches: false } as MediaQueryListEvent);
    }
    expect(spy).toHaveBeenCalledWith(false);
    unsub();
    expect(listeners.size).toBe(0);
  });
});
