import { useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';

interface Props {
  mode: 'confirm' | 'unsubscribe';
  token: string;
}

export default function WaitlistAction({ mode, token }: Props) {
  const copy = mode === 'confirm' ? pl.waitlist.confirmPage : pl.waitlist.unsubscribePage;
  const endpoint = mode === 'confirm' ? '/api/v1/waitlist/confirm' : '/api/v1/waitlist/unsubscribe';

  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  async function handleAction() {
    if (!token || submitting || done) return;
    setSubmitting(true);
    setError('');

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ token }),
      });

      if (response.ok) {
        setDone(true);
        return;
      }

      const body = (await response.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      setError(body.error?.message ?? copy.invalidToken);
    } catch {
      setError(pl.waitlist.networkError);
    } finally {
      setSubmitting(false);
    }
  }

  if (!token) {
    return (
      <div class="space-y-4" data-waitlist-action-missing>
        <p
          role="alert"
          class="rounded-[var(--radius-sm)] border border-[var(--status-danger-text)]/30 bg-[var(--status-danger-bg)] px-4 py-3 text-sm text-[var(--status-danger-text)]"
        >
          {copy.missingToken}
        </p>
        <a
          href="/"
          class="btn-press inline-flex min-h-[44px] items-center justify-center rounded-full bg-[var(--bg-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] no-underline shadow-[var(--shadow-ink)]"
        >
          {copy.backHome}
        </a>
      </div>
    );
  }

  if (done) {
    return (
      <div class="space-y-4" aria-live="polite" data-waitlist-action-done>
        <p class="rounded-[var(--radius-sm)] border border-[var(--status-ok-text)]/25 bg-[var(--status-ok-bg)] px-4 py-3 text-sm font-semibold text-[var(--status-ok-text)]">
          {copy.successHeading}
        </p>
        <p class="text-sm text-[var(--text-secondary)]">{copy.successBody}</p>
        <a
          href="/"
          class="btn-press inline-flex min-h-[44px] items-center justify-center rounded-full bg-[var(--bg-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] no-underline shadow-[var(--shadow-ink)]"
        >
          {copy.backHome}
        </a>
      </div>
    );
  }

  return (
    <div class="space-y-4">
      <p class="text-sm text-[var(--text-secondary)]">{copy.body}</p>
      {error && (
        <p
          role="alert"
          data-waitlist-action-error
          class="rounded-[var(--radius-sm)] border border-[var(--status-danger-text)]/30 bg-[var(--status-danger-bg)] px-4 py-3 text-sm text-[var(--status-danger-text)]"
        >
          {error}
        </p>
      )}
      <div class="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleAction()}
          data-waitlist-action-btn
          class="btn-press inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-full border border-transparent bg-[var(--bg-ink)] px-6 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] shadow-[var(--shadow-ink)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? copy.submitting : copy.button}
        </button>
        <a
          href="/"
          class="btn-press inline-flex min-h-[44px] items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-semibold text-[var(--text-primary)] no-underline"
        >
          {copy.backHome}
        </a>
      </div>
    </div>
  );
}
