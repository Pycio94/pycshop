import { useEffect, useRef, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import { buildDirectOrderMailto, getDirectContactEmail } from '../../lib/client/contact-mode';
import {
  getTurnstileSiteKey,
  loadTurnstileScript,
  TEST_TURNSTILE_CLIENT_TOKEN,
} from '../../lib/client/turnstile';

export interface DirectOrderEventDetail {
  variantId: string;
  productTitle: string;
  variantLabel: string;
  sku: string;
  priceFormatted: string;
  maxPerOrder: number;
  opener?: HTMLElement | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidContactClient(value: string): boolean {
  const trimmed = value.trim();
  if (EMAIL_PATTERN.test(trimmed)) return true;
  const digits = trimmed.replace(/\D/g, '');
  return /^[+\d\s\-()]+$/.test(trimmed) && digits.length >= 9 && digits.length <= 15;
}

export default function DirectOrderDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);

  const [target, setTarget] = useState<DirectOrderEventDetail | null>(null);
  const [buyerName, setBuyerName] = useState('');
  const [buyerContact, setBuyerContact] = useState('');
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState(() =>
    getTurnstileSiteKey() ? '' : TEST_TURNSTILE_CLIENT_TOKEN,
  );

  const contactEmail = getDirectContactEmail();

  useEffect(() => {
    function handleOpen(event: Event) {
      const detail = (event as CustomEvent<DirectOrderEventDetail>).detail;
      if (!detail?.variantId) return;

      openerRef.current = detail.opener ?? (document.activeElement as HTMLElement | null);
      setTarget(detail);
      setQty(1);
      setError('');
      setSubmitted(false);

      const dialog = dialogRef.current;
      if (dialog && !dialog.open) {
        dialog.showModal();
      }

      const siteKey = getTurnstileSiteKey();
      if (siteKey) {
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.reset(widgetIdRef.current);
          setTurnstileToken('');
        } else {
          void loadTurnstileScript().then((api) => {
            if (!api || !turnstileContainerRef.current || widgetIdRef.current) return;
            widgetIdRef.current = api.render(turnstileContainerRef.current, {
              sitekey: siteKey,
              appearance: 'interaction-only',
              callback: (token) => setTurnstileToken(token),
              'expired-callback': () => setTurnstileToken(''),
              'error-callback': () => setTurnstileToken(''),
            });
          });
        }
      }

      window.setTimeout(() => nameInputRef.current?.focus(), 0);
    }

    window.addEventListener('pyc:open-direct-order', handleOpen);
    return () => window.removeEventListener('pyc:open-direct-order', handleOpen);
  }, []);

  function closeDialog() {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
  }

  function handleDialogClose() {
    openerRef.current?.focus?.();
    openerRef.current = null;
  }

  async function handleSubmit(event: Event) {
    event.preventDefault();
    if (!target || submitting) return;

    const cleanName = buyerName.trim();
    if (cleanName.length < 2) {
      setError(pl.directContact.invalidName);
      return;
    }

    const cleanContact = buyerContact.trim();
    if (!isValidContactClient(cleanContact)) {
      setError(pl.directContact.invalidContact);
      return;
    }

    const siteKey = getTurnstileSiteKey();
    const token = siteKey ? turnstileToken : TEST_TURNSTILE_CLIENT_TOKEN;
    if (siteKey && !token) {
      setError(pl.directContact.botCheckFailed);
      return;
    }

    setError('');
    setSubmitting(true);

    try {
      const response = await fetch('/api/v1/inquiries', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          variantId: target.variantId,
          qty,
          buyerName: cleanName,
          buyerContact: cleanContact,
          ...(note.trim() ? { note: note.trim() } : {}),
          turnstileToken: token,
        }),
      });

      const body = (await response.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string };
      };

      if (response.ok) {
        setSubmitted(true);
        setNote('');
        return;
      }

      if (body.error?.code === 'RATE_LIMITED') {
        setError(pl.directContact.rateLimited);
      } else if (body.error?.code === 'BOT_CHECK_FAILED') {
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.reset(widgetIdRef.current);
          setTurnstileToken('');
        }
        setError(pl.directContact.botCheckFailed);
      } else {
        setError(body.error?.message ?? pl.directContact.genericError);
      }
    } catch {
      setError(pl.directContact.networkError);
    } finally {
      setSubmitting(false);
    }
  }

  const maxQty = Math.max(1, target?.maxPerOrder ?? 1);
  const directMailtoHref = target
    ? buildDirectOrderMailto({
        productTitle: target.productTitle,
        variantLabel: target.variantLabel,
        priceFormatted: target.priceFormatted,
        sku: target.sku,
        contactEmail,
      })
    : `mailto:${contactEmail}`;

  return (
    <dialog
      ref={dialogRef}
      onClose={handleDialogClose}
      aria-labelledby="direct-order-title"
      data-direct-order-dialog
      class="surface-raised m-auto max-h-[92dvh] w-[min(94vw,30rem)] overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--border-subtle)] p-6 text-[var(--text-primary)] backdrop:bg-[#16182e]/45 sm:p-7"
    >
      <div class="space-y-5">
        <header class="flex items-start justify-between gap-3">
          <div class="space-y-1">
            <h2 id="direct-order-title" class="text-[var(--text-xl)] font-bold tracking-tight">
              {pl.directContact.dialogTitle}
            </h2>
            <p class="text-xs leading-relaxed text-[var(--text-secondary)]">
              {pl.directContact.dialogSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={closeDialog}
            aria-label={pl.directContact.closeCta}
            class="btn-press inline-flex h-[44px] w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] text-lg font-medium text-[var(--text-primary)]"
          >
            ×
          </button>
        </header>

        {target && (
          <div class="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 text-sm">
            <p class="font-semibold text-[var(--text-primary)]">{target.productTitle}</p>
            <p class="text-xs text-[var(--text-secondary)]">
              {target.variantLabel} · <span class="tabular-nums">{target.priceFormatted}</span>
            </p>
          </div>
        )}

        {submitted ? (
          <div class="space-y-4" aria-live="polite" data-direct-order-success>
            <div class="rounded-[var(--radius-sm)] border border-[var(--status-ok-text)]/25 bg-[var(--status-ok-bg)] px-4 py-3 text-[var(--status-ok-text)]">
              <p class="text-sm font-semibold">{pl.directContact.successHeading}</p>
              <p class="mt-1 text-xs leading-relaxed">{pl.directContact.successBody}</p>
            </div>
            <button
              type="button"
              onClick={closeDialog}
              class="btn-press inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-full border border-transparent bg-[var(--bg-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] shadow-[var(--shadow-ink)]"
            >
              {pl.directContact.closeCta}
            </button>
          </div>
        ) : (
          <form noValidate onSubmit={(e) => void handleSubmit(e)} class="space-y-4">
            <div class="space-y-1.5">
              <label
                for="direct-order-name"
                class="block text-sm font-semibold text-[var(--text-primary)]"
              >
                {pl.directContact.nameLabel}
              </label>
              <input
                ref={nameInputRef}
                id="direct-order-name"
                type="text"
                autocomplete="name"
                required
                placeholder={pl.directContact.namePlaceholder}
                value={buyerName}
                onInput={(e) => setBuyerName((e.currentTarget as HTMLInputElement).value)}
                class="min-h-[44px] w-full rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>

            <div class="space-y-1.5">
              <label
                for="direct-order-contact"
                class="block text-sm font-semibold text-[var(--text-primary)]"
              >
                {pl.directContact.contactLabel}
              </label>
              <p class="text-xs text-[var(--text-muted)]">{pl.directContact.contactHint}</p>
              <input
                id="direct-order-contact"
                type="text"
                required
                placeholder={pl.directContact.contactPlaceholder}
                value={buyerContact}
                onInput={(e) => setBuyerContact((e.currentTarget as HTMLInputElement).value)}
                class="min-h-[44px] w-full rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>

            {maxQty > 1 && (
              <div class="flex items-center justify-between gap-3">
                <span class="text-sm font-semibold text-[var(--text-primary)]">
                  {pl.directContact.qtyLabel}
                </span>
                <div class="inline-flex items-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)]">
                  <button
                    type="button"
                    onClick={() => setQty((prev) => Math.max(1, prev - 1))}
                    disabled={qty <= 1}
                    aria-label={pl.cart.decreaseQty}
                    class="btn-press inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-l-full text-base font-bold disabled:opacity-40"
                  >
                    −
                  </button>
                  <span class="tabular-nums min-w-[2rem] text-center text-sm font-semibold">
                    {qty}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQty((prev) => Math.min(maxQty, prev + 1))}
                    disabled={qty >= maxQty}
                    aria-label={pl.cart.increaseQty}
                    class="btn-press inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-r-full text-base font-bold disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
              </div>
            )}

            <div class="space-y-1.5">
              <label
                for="direct-order-note"
                class="block text-sm font-semibold text-[var(--text-primary)]"
              >
                {pl.directContact.noteLabel}
              </label>
              <textarea
                id="direct-order-note"
                rows={2}
                maxLength={500}
                placeholder={pl.directContact.notePlaceholder}
                value={note}
                onInput={(e) => setNote((e.currentTarget as HTMLTextAreaElement).value)}
                class="w-full rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>

            {getTurnstileSiteKey() && <div ref={turnstileContainerRef} />}

            <div aria-live="polite" class="min-h-[1.25rem]">
              {error && (
                <p
                  role="alert"
                  class="text-xs font-medium text-[var(--status-danger-text)]"
                  data-direct-order-error
                >
                  {error}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              data-direct-order-submit
              class="btn-press inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-full border border-transparent bg-[var(--bg-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] shadow-[var(--shadow-ink)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? pl.directContact.submitting : pl.directContact.submitCta}
            </button>

            <p class="text-center text-xs text-[var(--text-muted)]">
              {pl.directContact.directEmailNotePrefix}{' '}
              <a
                href={directMailtoHref}
                data-direct-order-mailto
                class="font-medium text-[var(--accent)] underline underline-offset-4"
              >
                {contactEmail}
              </a>
            </p>
          </form>
        )}
      </div>
    </dialog>
  );
}
