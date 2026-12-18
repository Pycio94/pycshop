import type { GalleryPhotoItem } from '../../components/islands/GalleryViewer';

interface GalleryPayload {
  title: string;
  photos: GalleryPhotoItem[];
}

let initialized = false;

/**
 * Attaches one delegated click listener so GalleryViewer JS is downloaded only on first open.
 */
export function initGalleryTriggers(): void {
  if (typeof document === 'undefined' || initialized) return;
  initialized = true;

  document.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const trigger = target?.closest<HTMLElement>(
      '[data-gallery-trigger], [data-reel-open-gallery]',
    );
    if (!trigger) return;

    const galleryId = trigger.dataset.galleryId;
    if (!galleryId) return;

    const dataEl = document.querySelector<HTMLScriptElement>(
      `script[type="application/json"][data-gallery-data="${galleryId}"]`,
    );
    if (!dataEl?.textContent) return;

    event.preventDefault();

    let payload: GalleryPayload;
    try {
      payload = JSON.parse(dataEl.textContent) as GalleryPayload;
    } catch {
      return;
    }

    const initialIndex = Number.parseInt(trigger.dataset.galleryIndex ?? '0', 10) || 0;

    import('../../components/islands/GalleryViewer').then(({ openGalleryViewer }) => {
      openGalleryViewer({
        title: payload.title,
        photos: payload.photos,
        initialIndex,
        opener: trigger,
      });
    });
  });
}
