import { describe, expect, it } from 'vitest';
import { computeLayerWindow, isChapterTransition } from '../../src/lib/motion/reel';

describe('Reel pure helpers (SPEC.md §2.12)', () => {
  it('keeps at most 3 layers populated in forward scroll direction', () => {
    expect(computeLayerWindow(0, 5, 1)).toEqual([0, 1]);
    expect(computeLayerWindow(2, 5, 1)).toEqual([2, 3, 1]);
    expect(computeLayerWindow(4, 5, 1)).toEqual([4, 3]);
  });

  it('keeps at most 3 layers populated in reverse scroll direction', () => {
    expect(computeLayerWindow(2, 5, -1)).toEqual([2, 1, 3]);
    expect(computeLayerWindow(0, 5, -1)).toEqual([0, 1]);
  });

  it('handles empty and single-step reels cleanly', () => {
    expect(computeLayerWindow(0, 0, 1)).toEqual([]);
    expect(computeLayerWindow(0, 1, 1)).toEqual([0]);
  });

  it('detects intra-product vs cross-chapter transitions', () => {
    expect(isChapterTransition('hero', 'prod-1')).toBe(true);
    expect(isChapterTransition('prod-1', 'prod-2')).toBe(true);
    expect(isChapterTransition('prod-1', 'prod-1')).toBe(false);
  });
});
