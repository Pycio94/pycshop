import type { ComponentType } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';

interface BodyProps {
  onClose: () => void;
  isOpen: boolean;
}

/**
 * Tiny always-present shell for the slide-over native `<dialog>` CartDrawer.
 * Heavy drawer internals (`CartDrawerBody`) are dynamically imported on first open only.
 */
export default function CartDrawer() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [BodyComponent, setBodyComponent] = useState<ComponentType<BodyProps> | null>(null);

  useEffect(() => {
    function handleOpen(event: Event) {
      const custom = event as CustomEvent<{ opener?: HTMLElement | null }>;
      openerRef.current =
        custom.detail?.opener ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);

      const dialog = dialogRef.current;
      if (!dialog) return;

      if (!BodyComponent) {
        void import('./CartDrawerBody').then((mod) => {
          setBodyComponent(() => mod.default);
        });
      }

      if (!dialog.open) {
        dialog.showModal();
      }
      setIsOpen(true);
    }

    document.addEventListener('pyc:open-cart', handleOpen);
    return () => {
      document.removeEventListener('pyc:open-cart', handleOpen);
    };
  }, [BodyComponent]);

  function closeDrawer() {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
  }

  function handleDialogClose() {
    setIsOpen(false);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) {
      opener.focus();
    }
  }

  function handleBackdropClick(event: MouseEvent) {
    if (event.target === dialogRef.current) {
      closeDrawer();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      id="pyc-cart-drawer"
      aria-labelledby="pyc-cart-drawer-title"
      onClose={handleDialogClose}
      onClick={handleBackdropClick}
      class="pyc-dialog pyc-drawer"
      data-cart-drawer
    >
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
        <h2
          id="pyc-cart-drawer-title"
          class="text-[var(--text-lg)] font-bold tracking-tight text-[var(--text-primary)]"
        >
          {pl.cart.drawerTitle}
        </h2>
        <button
          type="button"
          onClick={closeDrawer}
          aria-label={pl.ui.close}
          data-cart-close
          class="btn-press inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-raised-sm)]"
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </div>

      {BodyComponent ? (
        <BodyComponent onClose={closeDrawer} isOpen={isOpen} />
      ) : (
        <div class="flex-1 p-5 text-sm text-[var(--text-secondary)]">{pl.cart.loading}</div>
      )}
    </dialog>
  );
}
