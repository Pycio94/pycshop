import { useRef, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import {
  getTurnstileSiteKey,
  loadTurnstileScript,
  TEST_TURNSTILE_CLIENT_TOKEN,
} from '../../lib/client/turnstile';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Props {
  source?: string;
}

export default function WaitlistForm({ source = 'home' }: Props) {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [turnstileToken, setTurnstileToken] = useState(() =>
    getTurnstileSiteKey() ? '' : TEST_TURNSTILE_CLIENT_TOKEN,
  );

  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const warmedRef = useRef(false);

  function prewarmTurnstile() {
    if (warmedRef.current) return;
    const siteKey = getTurnstileSiteKey();
    if (!siteKey) return;
    warmedRef.current = true;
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

  async function handleSubmit(event: Event) {
    event.preventDefault();
    if (submitting) return;

    const normalized = email.trim();
    if (!EMAIL_REGEX.test(normalized)) {
      setSuccessMessage('');
      setError(pl.waitlist.invalidEmail);
      return;
    }

    const siteKey = getTurnstileSiteKey();
    const token = siteKey ? turnstileToken : TEST_TURNSTILE_CLIENT_TOKEN;
    if (siteKey && !token) {
      setSuccessMessage('');
      setError(pl.waitlist.botCheckFailed);
      return;
    }

    setError('');
    setSuccessMessage('');
    setSubmitting(true);

    try {
      const response = await fetch('/api/v1/waitlist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          email: normalized,
          turnstileToken: token,
          source,
        }),
      });

      const body = (await response.json().catch(() => ({}))) as {
        message?: string;
        error?: { code?: string; message?: string };
      };

      if (response.ok) {
        setEmail('');
        setSuccessMessage(body.message ?? pl.waitlist.uniformSuccess);
        return;
      }

      if (body.error?.code === 'RATE_LIMITED') {
        setError(pl.waitlist.rateLimited);
      } else if (body.error?.code === 'BOT_CHECK_FAILED') {
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.reset(widgetIdRef.current);
          setTurnstileToken('');
        }
        setError(pl.waitlist.botCheckFailed);
      } else {
        setError(body.error?.message ?? pl.waitlist.invalidEmail);
      }
    } catch {
      setError(pl.waitlist.networkError);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void handleSubmit(event)}
      class="space-y-3"
      data-waitlist-form
    >
      <div class="space-y-1.5">
        <label for="waitlist-email" class="block text-sm font-semibold text-[var(--text-primary)]">
          {pl.waitlist.emailLabel}
        </label>
        <p id="waitlist-email-hint" class="text-xs text-[var(--text-muted)]">
          {pl.waitlist.emailHint}
        </p>
        <div class="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
          <input
            id="waitlist-email"
            name="email"
            type="email"
            inputMode="email"
            autocomplete="email"
            required
            placeholder={pl.waitlist.emailPlaceholder}
            value={email}
            onFocus={prewarmTurnstile}
            onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={
              error ? 'waitlist-email-hint waitlist-email-error' : 'waitlist-email-hint'
            }
            class="min-h-[44px] flex-1 rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-4 py-2 text-sm text-[var(--text-primary)]"
          />
          <button
            type="submit"
            disabled={submitting}
            data-waitlist-submit
            class="btn-press inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent bg-[var(--bg-ink)] px-6 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] shadow-[var(--shadow-ink)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? pl.waitlist.submitting : pl.waitlist.submitCta}
          </button>
        </div>
      </div>

      {getTurnstileSiteKey() && <div ref={turnstileContainerRef} />}

      <p class="text-xs leading-relaxed text-[var(--text-muted)]">
        {pl.waitlist.consentPrefix}{' '}
        <a
          href="/polityka-prywatnosci"
          class="font-medium text-[var(--text-secondary)] underline underline-offset-2"
        >
          {pl.waitlist.consentPrivacyLink}
        </a>
        {pl.waitlist.consentSuffix}
      </p>

      <div aria-live="polite" class="min-h-[1.5rem]">
        {error && (
          <p
            id="waitlist-email-error"
            role="alert"
            class="text-xs font-medium text-[var(--status-danger-text)]"
            data-waitlist-error
          >
            {error}
          </p>
        )}
        {successMessage && (
          <p
            class="rounded-[var(--radius-sm)] border border-[var(--status-ok-text)]/25 bg-[var(--status-ok-bg)] px-3.5 py-2.5 text-sm font-medium text-[var(--status-ok-text)]"
            data-waitlist-success
          >
            {successMessage}
          </p>
        )}
      </div>
    </form>
  );
}
