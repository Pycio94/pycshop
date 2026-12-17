import { onReducedMotionChange, prefersReducedMotion } from './reduced-motion';

function revealElement(el: Element): void {
  el.setAttribute('data-reveal', 'visible');
}

function revealAll(elements: NodeListOf<Element>): void {
  elements.forEach(revealElement);
}

function isInInitialViewport(el: Element, viewportHeight: number): boolean {
  const rect = el.getBoundingClientRect();
  return rect.top < viewportHeight * 0.95;
}

/**
 * Initializes one-time IntersectionObserver entrances for elements marked with `data-reveal`.
 * Above-the-fold elements and reduced-motion sessions reveal immediately without animation.
 */
export function initReveal(): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }

  const elements = document.querySelectorAll('[data-reveal]');
  if (elements.length === 0) {
    return () => {};
  }

  if (prefersReducedMotion() || typeof IntersectionObserver !== 'function') {
    revealAll(elements);
    return () => {};
  }

  const viewportHeight =
    typeof window !== 'undefined' ? window.innerHeight || document.documentElement.clientHeight : 0;

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          revealElement(entry.target);
          observer.unobserve(entry.target);
        }
      }
    },
    {
      threshold: 0.12,
      rootMargin: '0px 0px -6% 0px',
    },
  );

  elements.forEach((el) => {
    if (isInInitialViewport(el, viewportHeight)) {
      revealElement(el);
    } else {
      el.setAttribute('data-reveal', 'pending');
      observer.observe(el);
    }
  });

  const unsubscribeMotion = onReducedMotionChange((reduced) => {
    if (reduced) {
      observer.disconnect();
      revealAll(elements);
    }
  });

  return () => {
    observer.disconnect();
    unsubscribeMotion();
  };
}
