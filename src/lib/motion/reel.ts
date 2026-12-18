import { onReducedMotionChange, prefersReducedMotion } from './reduced-motion';

export type ScrollDirection = 1 | -1;

export interface ReelStepPayload {
  src: string;
  srcset: string;
  sizes: string;
  alt: string;
  caption: string;
  dominantColor: string;
  lqip: string;
  chapter: string;
  productId: string;
  photoKey: string;
  galleryId: string;
  galleryIndex: number;
}

/**
 * Computes at most 3 step indices to keep populated in the reel stage:
 * active, previous (or opposite neighbor), and next in scroll direction.
 */
export function computeLayerWindow(
  activeIndex: number,
  totalSteps: number,
  direction: ScrollDirection,
): number[] {
  if (totalSteps <= 0) return [];
  const clamped = Math.max(0, Math.min(activeIndex, totalSteps - 1));
  const indices: number[] = [clamped];
  const ahead = clamped + direction;
  const behind = clamped - direction;

  if (ahead >= 0 && ahead < totalSteps) {
    indices.push(ahead);
  }
  if (behind >= 0 && behind < totalSteps && indices.length < 3) {
    indices.push(behind);
  }
  return indices;
}

/**
 * Returns true when moving across distinct chapters (uses longer scale+fade transition).
 */
export function isChapterTransition(prevChapter: string, nextChapter: string): boolean {
  return prevChapter !== nextChapter;
}

function readStepPayload(el: HTMLElement): ReelStepPayload {
  return {
    src: el.dataset.reelSrc ?? '',
    srcset: el.dataset.reelSrcset ?? '',
    sizes: el.dataset.reelSizes ?? '',
    alt: el.dataset.reelAlt ?? '',
    caption: el.dataset.reelCaption ?? '',
    dominantColor: el.dataset.reelColor ?? '',
    lqip: el.dataset.reelLqip ?? '',
    chapter: el.dataset.reelChapter ?? '',
    productId: el.dataset.reelProductId ?? '',
    photoKey: el.dataset.reelPhotoKey ?? '',
    galleryId: el.dataset.reelGalleryId ?? '',
    galleryIndex: Number.parseInt(el.dataset.reelGalleryIndex ?? '0', 10) || 0,
  };
}

function populateLayer(img: HTMLImageElement, step: ReelStepPayload): void {
  if (img.dataset.stepSrc === step.src && img.getAttribute('src')) {
    return;
  }
  img.dataset.stepSrc = step.src;
  img.alt = step.alt;
  img.style.backgroundColor = step.dominantColor || 'var(--bg-sunken)';
  img.style.backgroundImage = step.lqip ? `url('${step.lqip}')` : '';
  img.style.backgroundSize = 'cover';
  img.style.backgroundPosition = 'center';
  if (step.srcset) img.srcset = step.srcset;
  else img.removeAttribute('srcset');
  if (step.sizes) img.sizes = step.sizes;
  img.src = step.src;
}

function clearLayer(img: HTMLImageElement): void {
  img.removeAttribute('src');
  img.removeAttribute('srcset');
  img.removeAttribute('data-step-src');
  img.dataset.active = 'false';
  img.removeAttribute('data-transition');
  img.removeAttribute('data-entering');
  img.removeAttribute('data-transitioning');
}

function decodeWithTimeout(img: HTMLImageElement, timeoutMs = 250): Promise<void> {
  if (typeof img.decode !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    img.decode().then(
      () => {
        window.clearTimeout(timer);
        done();
      },
      () => {
        window.clearTimeout(timer);
        done();
      },
    );
  });
}

function shouldUseStickyMode(stepCount: number): boolean {
  if (stepCount <= 1) return false;
  if (prefersReducedMotion()) return false;
  if (typeof window === 'undefined' || window.innerHeight < 600) return false;
  if (typeof IntersectionObserver !== 'function') return false;
  return true;
}

/**
 * Progressively enhances `.pyc-reel` with a sticky 3-layer stage driven by one IntersectionObserver.
 */
export function initReel(): () => void {
  if (typeof document === 'undefined') return () => {};
  const root = document.querySelector<HTMLElement>('[data-reel-root]');
  if (!root) return () => {};

  const stage = root.querySelector<HTMLElement>('[data-reel-stage]');
  const layers = Array.from(root.querySelectorAll<HTMLImageElement>('[data-reel-layer]')).slice(
    0,
    3,
  );
  const stepEls = Array.from(root.querySelectorAll<HTMLElement>('[data-reel-step]'));
  const captionEl = root.querySelector<HTMLElement>('[data-reel-caption]');
  const openGalleryBtn = root.querySelector<HTMLButtonElement>('[data-reel-open-gallery]');

  if (!stage || layers.length < 2 || stepEls.length === 0) {
    root.dataset.reelMode = 'plain';
    return () => {};
  }

  const reelRoot = root;
  const reelStage = stage;
  const steps = stepEls.map(readStepPayload);
  let activeIndex = 0;
  let activeLayerSlot = 0;
  let direction: ScrollDirection = 1;
  let transitionToken = 0;
  let observer: IntersectionObserver | null = null;
  let cleanups: Array<() => void> = [];

  function syncControls(step: ReelStepPayload): void {
    if (captionEl) {
      captionEl.textContent = step.caption;
    }
    if (openGalleryBtn) {
      const canOpen = Boolean(step.galleryId);
      openGalleryBtn.hidden = !canOpen;
      if (canOpen) {
        openGalleryBtn.dataset.galleryId = step.galleryId;
        openGalleryBtn.dataset.galleryIndex = String(step.galleryIndex);
      }
    }
  }

  function preloadNeighbor(targetIndex: number, excludeSlots: Set<number>): void {
    const windowIds = computeLayerWindow(targetIndex, steps.length, direction);
    const neighborIndex = windowIds.find((idx) => idx !== targetIndex);
    const freeSlot = layers.findIndex((_, i) => !excludeSlots.has(i));
    if (freeSlot === -1) return;

    if (neighborIndex === undefined) {
      clearLayer(layers[freeSlot]);
      return;
    }
    populateLayer(layers[freeSlot], steps[neighborIndex]);
    layers[freeSlot].dataset.active = 'false';
    layers[freeSlot].removeAttribute('data-transition');
  }

  function transitionTo(nextIndex: number): void {
    if (nextIndex < 0 || nextIndex >= steps.length || nextIndex === activeIndex) return;

    const prevIndex = activeIndex;
    const prevStep = steps[prevIndex];
    const nextStep = steps[nextIndex];
    direction = nextIndex > prevIndex ? 1 : -1;
    activeIndex = nextIndex;
    const token = ++transitionToken;

    const outgoingSlot = activeLayerSlot;
    const incomingSlot = (outgoingSlot + 1) % layers.length;
    const incoming = layers[incomingSlot];
    const outgoing = layers[outgoingSlot];
    const chapterChange = isChapterTransition(prevStep.chapter, nextStep.chapter);

    populateLayer(incoming, nextStep);
    syncControls(nextStep);

    decodeWithTimeout(incoming).then(() => {
      if (token !== transitionToken) return;

      const transitionKind = chapterChange ? 'chapter' : 'intra';
      incoming.dataset.transition = transitionKind;
      outgoing.dataset.transition = transitionKind;
      if (chapterChange) {
        incoming.dataset.entering = 'chapter';
      } else {
        incoming.removeAttribute('data-entering');
      }
      incoming.dataset.transitioning = 'true';
      outgoing.dataset.transitioning = 'true';

      // Force style flush so discrete transition starts cleanly after decode.
      void incoming.offsetWidth;

      activeLayerSlot = incomingSlot;
      incoming.removeAttribute('data-entering');
      incoming.dataset.active = 'true';
      outgoing.dataset.active = 'false';

      const finish = () => {
        if (token !== transitionToken) return;
        incoming.removeAttribute('data-transitioning');
        outgoing.removeAttribute('data-transitioning');
        preloadNeighbor(activeIndex, new Set([incomingSlot, outgoingSlot]));
      };

      const onEnd = () => finish();
      incoming.addEventListener('transitionend', onEnd, { once: true });
      window.setTimeout(finish, chapterChange ? 750 : 420);
    });
  }

  function activateSticky(): void {
    if (observer) return;
    reelRoot.dataset.reelMode = 'sticky';
    reelStage.setAttribute('aria-hidden', 'true');
    syncControls(steps[activeIndex]);

    observer = new IntersectionObserver(
      (entries) => {
        let bestIndex: number | null = null;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = stepEls.indexOf(entry.target as HTMLElement);
            if (idx !== -1) bestIndex = idx;
          }
        }
        if (bestIndex !== null) {
          transitionTo(bestIndex);
        }
      },
      { rootMargin: '-40% 0px -40% 0px', threshold: 0 },
    );

    stepEls.forEach((el) => observer?.observe(el));

    const onVariantPhoto = (event: Event) => {
      const detail = (event as CustomEvent<{ productId?: string; photoKey?: string }>).detail;
      if (!detail?.productId || !detail?.photoKey) return;
      const matchIndex = steps.findIndex(
        (s) => s.productId === detail.productId && s.photoKey === detail.photoKey,
      );
      if (matchIndex !== -1) {
        transitionTo(matchIndex);
      }
    };

    document.addEventListener('pyc:variant-photo', onVariantPhoto);
    cleanups.push(() => document.removeEventListener('pyc:variant-photo', onVariantPhoto));
  }

  function deactivateSticky(): void {
    observer?.disconnect();
    observer = null;
    cleanups.forEach((fn) => fn());
    cleanups = [];
    reelRoot.dataset.reelMode = 'plain';
    reelStage.removeAttribute('aria-hidden');
  }

  const syncMode = () => {
    if (shouldUseStickyMode(steps.length)) {
      activateSticky();
    } else {
      deactivateSticky();
    }
  };

  syncMode();

  const unsubscribeMotion = onReducedMotionChange(syncMode);
  let resizeTimer: number | undefined;
  const onResize = () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(syncMode, 150);
  };
  window.addEventListener('resize', onResize, { passive: true });

  return () => {
    deactivateSticky();
    unsubscribeMotion();
    window.removeEventListener('resize', onResize);
  };
}
