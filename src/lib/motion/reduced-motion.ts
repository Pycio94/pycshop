const QUERY = '(prefers-reduced-motion: reduce)';

let cachedMediaQuery: MediaQueryList | null = null;

function getMediaQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  if (!cachedMediaQuery) {
    cachedMediaQuery = window.matchMedia(QUERY);
  }
  return cachedMediaQuery;
}

/**
 * Reads the user's current reduced-motion preference once and caches the MediaQueryList.
 */
export function prefersReducedMotion(): boolean {
  return getMediaQuery()?.matches ?? false;
}

/**
 * Subscribes to live changes in prefers-reduced-motion and returns an unsubscribe callback.
 */
export function onReducedMotionChange(listener: (reduced: boolean) => void): () => void {
  const mql = getMediaQuery();
  if (!mql) {
    return () => {};
  }

  const handler = (event: MediaQueryListEvent) => {
    listener(event.matches);
  };

  mql.addEventListener('change', handler);
  return () => {
    mql.removeEventListener('change', handler);
  };
}
