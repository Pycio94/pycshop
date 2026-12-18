import { render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import { prefersReducedMotion } from '../../lib/motion/reduced-motion';

export interface GalleryPhotoItem {
  key: string;
  src: string;
  srcset: string;
  sizes: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
  dominantColor: string;
  lqip: string;
}

interface GalleryViewerState {
  open: boolean;
  title: string;
  photos: GalleryPhotoItem[];
  initialIndex: number;
  opener: HTMLElement | null;
}

function GalleryDialog({ state, onClose }: { state: GalleryViewerState; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(state.initialIndex);

  const total = state.photos.length;

  const scrollToIndex = useCallback(
    (index: number, instant = false) => {
      const clamped = Math.max(0, Math.min(index, total - 1));
      setActiveIndex(clamped);
      const strip = stripRef.current;
      if (!strip) return;
      const targetLeft = clamped * strip.clientWidth;
      strip.scrollTo({
        left: targetLeft,
        behavior: instant || prefersReducedMotion() ? 'instant' : 'smooth',
      });
    },
    [total],
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (state.open) {
      setActiveIndex(state.initialIndex);
      if (!dialog.open) {
        dialog.showModal();
      }
      requestAnimationFrame(() => {
        scrollToIndex(state.initialIndex, true);
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [state.open, state.initialIndex, state.photos, scrollToIndex]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      onClose();
      state.opener?.focus();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        scrollToIndex(activeIndex + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        scrollToIndex(activeIndex - 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        scrollToIndex(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        scrollToIndex(total - 1);
      }
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('keydown', handleKeyDown);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeIndex, total, onClose, scrollToIndex, state.opener]);

  function handleStripScroll() {
    const strip = stripRef.current;
    if (!strip || strip.clientWidth === 0) return;
    const next = Math.round(strip.scrollLeft / strip.clientWidth);
    if (next !== activeIndex && next >= 0 && next < total) {
      setActiveIndex(next);
    }
  }

  function handleBackdropClick(event: MouseEvent) {
    if (event.target === dialogRef.current) {
      dialogRef.current?.close();
    }
  }

  const current = state.photos[activeIndex] ?? state.photos[0];
  const liveLabel = current
    ? `${pl.gallery.counterPrefix} ${activeIndex + 1} ${pl.gallery.counterOf} ${total}${
        current.caption || current.alt ? `: ${current.caption || current.alt}` : ''
      }`
    : '';

  return (
    <dialog
      ref={dialogRef}
      aria-label={state.title}
      onClick={handleBackdropClick}
      class="pyc-dialog pyc-gallery-dialog"
    >
      <div class="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
        <div class="flex min-w-0 items-baseline gap-3">
          <h2 class="truncate text-base font-semibold text-[var(--text-primary)]">{state.title}</h2>
          <span class="tabular-nums shrink-0 text-xs font-semibold text-[var(--text-secondary)]">
            {activeIndex + 1} / {total}
          </span>
        </div>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label={pl.gallery.close}
          class="btn-press inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>

      <div ref={stripRef} onScroll={handleStripScroll} class="pyc-gallery-strip" data-gallery-strip>
        {state.photos.map((photo, index) => {
          const shouldLoad = Math.abs(index - activeIndex) <= 1;
          return (
            <div key={photo.key} class="pyc-gallery-slide">
              <img
                src={shouldLoad ? photo.src : undefined}
                srcset={shouldLoad ? photo.srcset : undefined}
                sizes={shouldLoad ? photo.sizes : undefined}
                width={photo.width}
                height={photo.height}
                alt={photo.alt}
                decoding="async"
                style={{
                  backgroundColor: photo.dominantColor || 'var(--bg-sunken)',
                  backgroundImage: photo.lqip ? `url('${photo.lqip}')` : undefined,
                  backgroundSize: 'cover',
                }}
              />
            </div>
          );
        })}
      </div>

      <div class="space-y-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
        <div class="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={activeIndex <= 0}
            onClick={() => scrollToIndex(activeIndex - 1)}
            aria-label={pl.gallery.previous}
            class="btn-press inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-4 text-sm font-semibold text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            ←
          </button>

          <p class="min-h-[1.25rem] flex-1 text-center text-xs text-[var(--text-secondary)]">
            {current?.caption || current?.alt}
          </p>

          <button
            type="button"
            disabled={activeIndex >= total - 1}
            onClick={() => scrollToIndex(activeIndex + 1)}
            aria-label={pl.gallery.next}
            class="btn-press inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-4 text-sm font-semibold text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            →
          </button>
        </div>

        {total > 1 && (
          <div
            class="flex gap-2 overflow-x-auto pb-1"
            role="group"
            aria-label={pl.gallery.thumbnailsLabel}
          >
            {state.photos.map((photo, index) => {
              const selected = index === activeIndex;
              return (
                <button
                  key={photo.key}
                  type="button"
                  onClick={() => scrollToIndex(index)}
                  aria-label={`${pl.gallery.counterPrefix} ${index + 1} ${pl.gallery.counterOf} ${total}`}
                  aria-current={selected ? 'true' : undefined}
                  class={[
                    'btn-press h-11 w-11 shrink-0 cursor-pointer overflow-hidden rounded-[var(--radius-sm)] border p-0',
                    selected ? 'border-2 border-[var(--accent)]' : 'border-[var(--border-subtle)]',
                  ].join(' ')}
                >
                  <img
                    src={photo.src}
                    alt=""
                    aria-hidden="true"
                    width={44}
                    height={44}
                    class="h-full w-full object-cover"
                    loading="lazy"
                  />
                </button>
              );
            })}
          </div>
        )}

        <div class="sr-only" aria-live="polite" data-gallery-live>
          {liveLabel}
        </div>
      </div>
    </dialog>
  );
}

let mountNode: HTMLDivElement | null = null;
let currentState: GalleryViewerState = {
  open: false,
  title: '',
  photos: [],
  initialIndex: 0,
  opener: null,
};

function renderSingleton() {
  if (!mountNode) {
    mountNode = document.createElement('div');
    mountNode.dataset.galleryRoot = 'true';
    document.body.appendChild(mountNode);
  }
  render(
    <GalleryDialog
      state={currentState}
      onClose={() => {
        currentState = { ...currentState, open: false };
        renderSingleton();
      }}
    />,
    mountNode,
  );
}

/**
 * Lazily mounts and opens the native `<dialog>` gallery viewer at the requested photo index.
 */
export function openGalleryViewer(options: {
  title: string;
  photos: GalleryPhotoItem[];
  initialIndex: number;
  opener: HTMLElement | null;
}): void {
  if (typeof document === 'undefined' || options.photos.length === 0) return;
  currentState = {
    open: true,
    title: options.title,
    photos: options.photos,
    initialIndex: Math.max(0, Math.min(options.initialIndex, options.photos.length - 1)),
    opener: options.opener,
  };
  renderSingleton();
}
