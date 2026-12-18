import { onReducedMotionChange, prefersReducedMotion } from './reduced-motion';

interface NavigatorWithConnection extends Navigator {
  connection?: {
    saveData?: boolean;
  };
}

export function isDataSaverEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as NavigatorWithConnection).connection?.saveData);
}

/**
 * Coordinates lazy silent loop videos: at most one plays at a time, only when >= 50% visible,
 * and never autoplays under prefers-reduced-motion or Save-Data.
 */
export function initMediaVideos(): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }

  const wrappers = Array.from(document.querySelectorAll<HTMLElement>('[data-media-video]'));
  if (wrappers.length === 0) {
    return () => {};
  }

  let activeVideo: HTMLVideoElement | null = null;
  const userPaused = new WeakSet<HTMLVideoElement>();

  const pauseOthers = (target: HTMLVideoElement) => {
    if (activeVideo && activeVideo !== target && !activeVideo.paused) {
      activeVideo.pause();
    }
    activeVideo = target;
  };

  const syncButton = (wrapper: HTMLElement, playing: boolean) => {
    const button = wrapper.querySelector<HTMLButtonElement>('[data-video-toggle]');
    if (!button) return;
    button.setAttribute('aria-pressed', playing ? 'true' : 'false');
    const playLabel = button.dataset.labelPlay ?? 'Odtwórz wideo';
    const pauseLabel = button.dataset.labelPause ?? 'Wstrzymaj wideo';
    button.setAttribute('aria-label', playing ? pauseLabel : playLabel);
    const labelNode = button.querySelector('[data-video-toggle-text]');
    if (labelNode) {
      labelNode.textContent = playing ? pauseLabel : playLabel;
    }
  };

  for (const wrapper of wrappers) {
    const video = wrapper.querySelector<HTMLVideoElement>('video');
    const button = wrapper.querySelector<HTMLButtonElement>('[data-video-toggle]');
    if (!video || !button) continue;

    button.addEventListener('click', () => {
      if (video.paused) {
        userPaused.delete(video);
        pauseOthers(video);
        void video.play().catch(() => {});
        syncButton(wrapper, true);
      } else {
        userPaused.add(video);
        video.pause();
        syncButton(wrapper, false);
      }
    });
  }

  if (typeof IntersectionObserver !== 'function') {
    return () => {};
  }

  const canAutoplay = () => !prefersReducedMotion() && !isDataSaverEnabled();

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const wrapper = entry.target as HTMLElement;
        const video = wrapper.querySelector<HTMLVideoElement>('video');
        if (!video) continue;

        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          if (canAutoplay() && !userPaused.has(video)) {
            pauseOthers(video);
            void video.play().catch(() => {});
            syncButton(wrapper, true);
          }
        } else if (!video.paused) {
          video.pause();
          if (activeVideo === video) {
            activeVideo = null;
          }
          syncButton(wrapper, false);
        }
      }
    },
    { threshold: [0, 0.5] },
  );

  for (const wrapper of wrappers) {
    observer.observe(wrapper);
  }

  const unsubscribeMotion = onReducedMotionChange((reduced) => {
    if (reduced && activeVideo && !activeVideo.paused) {
      activeVideo.pause();
      activeVideo = null;
    }
  });

  return () => {
    observer.disconnect();
    unsubscribeMotion();
  };
}
