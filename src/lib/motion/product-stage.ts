import type { CmsDrop, CmsSiteSettings, MediaPhoto, MediaVideo } from '../cms/schemas';
import { prefersReducedMotion } from './reduced-motion';

export interface ResolvedHeroMedia {
  photo: MediaPhoto;
  video: MediaVideo | null;
  aspectRatio: number;
  isLandscape: boolean;
}

/**
 * Resolves Hero presentation media for the home page:
 * drop.coverVideo (poster-first) -> drop.coverPhoto -> siteSettings.heroCoverPhoto.
 */
export function resolveHeroMedia(
  drop: Pick<CmsDrop, 'coverPhoto' | 'coverVideo'> | null | undefined,
  siteSettings: Pick<CmsSiteSettings, 'heroCoverPhoto'>,
): ResolvedHeroMedia {
  const video = drop?.coverVideo ?? null;
  const photo = video?.poster ?? drop?.coverPhoto ?? siteSettings.heroCoverPhoto;
  const isLandscape = photo.asset.width > photo.asset.height;
  const aspectRatio = isLandscape ? 16 / 9 : 4 / 5;
  return { photo, video, aspectRatio, isLandscape };
}

/**
 * Finds a photo's index by its Sanity `_key` (or `-1` if missing).
 */
export function findPhotoIndexByKey(
  photos: ReadonlyArray<Pick<MediaPhoto, 'key'>>,
  photoKey: string,
): number {
  if (!photoKey) return -1;
  return photos.findIndex((photo) => photo.key === photoKey);
}

interface StagePhotoData {
  index: number;
  key: string;
  src: string;
  srcset: string;
  sizes: string;
  alt: string;
  caption: string;
  color: string;
  lqip: string;
}

function readThumbData(el: HTMLElement): StagePhotoData {
  return {
    index: Number.parseInt(el.dataset.photoIndex ?? '0', 10) || 0,
    key: el.dataset.photoKey ?? '',
    src: el.dataset.photoSrc ?? '',
    srcset: el.dataset.photoSrcset ?? '',
    sizes: el.dataset.photoSizes ?? '',
    alt: el.dataset.photoAlt ?? '',
    caption: el.dataset.photoCaption ?? '',
    color: el.dataset.photoColor ?? '',
    lqip: el.dataset.photoLqip ?? '',
  };
}

function populateLayer(img: HTMLImageElement, photo: StagePhotoData): void {
  if (img.dataset.stageSrc === photo.src && img.getAttribute('src')) return;
  img.dataset.stageSrc = photo.src;
  img.alt = photo.alt;
  img.style.backgroundColor = photo.color || 'var(--bg-sunken)';
  img.style.backgroundImage = photo.lqip ? `url('${photo.lqip}')` : '';
  img.style.backgroundSize = 'cover';
  img.style.backgroundPosition = 'center';
  if (photo.srcset) img.srcset = photo.srcset;
  else img.removeAttribute('srcset');
  if (photo.sizes) img.sizes = photo.sizes;
  img.src = photo.src;
}

function decodeWithTimeout(img: HTMLImageElement, timeoutMs = 250): Promise<void> {
  if (prefersReducedMotion() || typeof img.decode !== 'function') {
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

interface StageController {
  productId: string;
  selectByIndex: (index: number) => void;
  selectByKey: (photoKey: string) => void;
}

/**
 * Enhances self-contained Picture-First product cards so gallery thumbnails
 * and `VariantSelector` (`pyc:variant-photo`) swap the card's lead photo inline.
 */
export function initProductStages(): () => void {
  if (typeof document === 'undefined') return () => {};

  const stageEls = Array.from(document.querySelectorAll<HTMLElement>('[data-product-stage]'));
  if (stageEls.length === 0) return () => {};

  const controllers = new Map<string, StageController>();
  const cleanups: Array<() => void> = [];

  for (const stage of stageEls) {
    if (stage.dataset.stageBound === 'true') continue;
    stage.dataset.stageBound = 'true';

    const productId = stage.dataset.productId ?? '';
    const layers = Array.from(stage.querySelectorAll<HTMLImageElement>('[data-stage-layer]')).slice(
      0,
      2,
    );
    if (!productId || layers.length < 2) continue;

    const openBtn = stage.querySelector<HTMLButtonElement>('[data-stage-open]');
    const captionEl = stage.querySelector<HTMLElement>('[data-stage-caption]');
    const thumbSelector = `[data-stage-thumb][data-product-id="${CSS.escape(productId)}"]`;
    const thumbEls = Array.from(document.querySelectorAll<HTMLElement>(thumbSelector));
    const photos = thumbEls.map(readThumbData);

    let activeSlot = 0;
    let activeIndex = 0;
    let token = 0;

    const syncThumbsAndTrigger = (photo: StagePhotoData) => {
      for (const thumb of thumbEls) {
        const isCurrent =
          (Number.parseInt(thumb.dataset.photoIndex ?? '-1', 10) || 0) === photo.index;
        if (isCurrent) thumb.setAttribute('aria-current', 'true');
        else thumb.removeAttribute('aria-current');
      }
      if (openBtn) {
        openBtn.dataset.galleryIndex = String(photo.index);
      }
      if (captionEl) {
        captionEl.textContent = photo.caption;
        captionEl.hidden = photo.caption.length === 0;
      }
    };

    const showPhoto = (photo: StagePhotoData) => {
      if (photo.index === activeIndex && layers[activeSlot].getAttribute('src')) {
        syncThumbsAndTrigger(photo);
        return;
      }

      activeIndex = photo.index;
      syncThumbsAndTrigger(photo);

      const currentToken = ++token;
      const incomingSlot = activeSlot === 0 ? 1 : 0;
      const incoming = layers[incomingSlot];
      const outgoing = layers[activeSlot];

      populateLayer(incoming, photo);

      decodeWithTimeout(incoming).then(() => {
        if (currentToken !== token) return;
        activeSlot = incomingSlot;
        incoming.dataset.active = 'true';
        outgoing.dataset.active = 'false';
      });
    };

    const selectByIndex = (index: number) => {
      const target = photos.find((item) => item.index === index);
      if (target) showPhoto(target);
    };

    const selectByKey = (photoKey: string) => {
      const idx = findPhotoIndexByKey(photos, photoKey);
      if (idx !== -1) showPhoto(photos[idx]);
    };

    controllers.set(productId, { productId, selectByIndex, selectByKey });

    for (const thumb of thumbEls) {
      const onClick = (event: Event) => {
        event.preventDefault();
        const photo = readThumbData(thumb);
        showPhoto(photo);
      };
      thumb.addEventListener('click', onClick);
      cleanups.push(() => thumb.removeEventListener('click', onClick));
    }
  }

  const onVariantPhoto = (event: Event) => {
    const detail = (event as CustomEvent<{ productId?: string; photoKey?: string }>).detail;
    if (!detail?.productId || !detail?.photoKey) return;
    controllers.get(detail.productId)?.selectByKey(detail.photoKey);
  };

  document.addEventListener('pyc:variant-photo', onVariantPhoto);
  cleanups.push(() => document.removeEventListener('pyc:variant-photo', onVariantPhoto));

  return () => {
    cleanups.forEach((fn) => fn());
  };
}
