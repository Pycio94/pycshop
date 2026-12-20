import { useEffect, useRef, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import type { StaticDisplayCatalog } from '../../lib/cms/queries';
import { clearCart, openCartDrawer } from '../../lib/client/cart-store';
import {
  formatCountdownParts,
  getServerNowMs,
  updateServerClock,
} from '../../lib/client/server-clock';
import { formatPln } from '../../lib/domain/money';
import type { ParcelSize, ShippingMethod, ShippingOption } from '../../lib/domain/shipping';

interface ReservationItem {
  variantId: string;
  qty: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

interface ActiveReservation {
  id: string;
  status: string;
  createdAt: number;
  expiresAt: number;
  remainingMs: number;
  items: ReservationItem[];
  subtotalMinor: number;
  maxParcelSize: ParcelSize;
  shippingOptions: ShippingOption[];
  currency: 'PLN';
}

interface CheckoutSuccess {
  reservationId: string;
  payment: {
    provider: string;
    providerRef: string;
    status: string;
    redirectUrl?: string | null;
    mode: string;
  };
  order?: {
    id: string;
    publicNumber: string;
    status: string;
    statusUrl: string;
  };
  summary: {
    items: ReservationItem[];
    subtotalMinor: number;
    shippingMethod: ShippingMethod;
    shippingMinor: number;
    totalMinor: number;
    currency: 'PLN';
  };
}

interface FieldError {
  field: string;
  message: string;
}

const POLISH_PHONE_REGEX = /^(\+48)?\d{9}$/;
const LOCKER_CODE_REGEX = /^[A-Z]{3}[0-9A-Z]{2,5}$/i;
const POSTAL_CODE_REGEX = /^\d{2}-\d{3}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export default function CheckoutForm() {
  const [loading, setLoading] = useState(true);
  const [reservation, setReservation] = useState<ActiveReservation | null>(null);
  const [catalog, setCatalog] = useState<StaticDisplayCatalog | null>(null);
  const [expired, setExpired] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);
  const [holdAnnouncement, setHoldAnnouncement] = useState('');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [shippingMethod, setShippingMethod] = useState<ShippingMethod>('inpost_locker');
  const [lockerCode, setLockerCode] = useState('');
  const [street, setStreet] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [city, setCity] = useState('');

  const [errors, setErrors] = useState<FieldError[]>([]);
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [cancelledNotice, setCancelledNotice] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [success, setSuccess] = useState<CheckoutSuccess | null>(null);

  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const announced5mRef = useRef(false);
  const announced1mRef = useRef(false);
  const announcedExpiredRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    if (new URLSearchParams(window.location.search).get('cancelled') === '1') {
      setCancelledNotice(true);
    }

    Promise.all([
      fetch('/api/v1/reservations/current', { headers: { Accept: 'application/json' } }),
      fetch('/catalog.json', { headers: { Accept: 'application/json' } }),
    ])
      .then(async ([resRes, catRes]) => {
        const receivedAt = Date.now();
        if (cancelled) return;

        if (catRes.ok) {
          const catData = (await catRes.json()) as StaticDisplayCatalog;
          setCatalog(catData);
        }

        if (resRes.ok) {
          const data = (await resRes.json()) as {
            serverNow: number;
            reservation: ActiveReservation | null;
          };
          updateServerClock(data.serverNow, startedAt, receivedAt);
          if (data.reservation) {
            setReservation(data.reservation);
            const initialRemaining = Math.max(0, data.reservation.expiresAt - getServerNowMs());
            setRemainingMs(initialRemaining);
            if (initialRemaining <= 0) {
              setExpired(true);
              setReservation(null);
            } else if (data.reservation.shippingOptions.length > 0) {
              setShippingMethod(data.reservation.shippingOptions[0].method);
            }
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSubmitError(pl.cart.errors.network);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!reservation || success) return;

    const tick = () => {
      const next = Math.max(0, reservation.expiresAt - getServerNowMs());
      setRemainingMs(next);

      if (next <= 5 * 60_000 && next > 60_000 && !announced5mRef.current) {
        announced5mRef.current = true;
        setHoldAnnouncement(pl.checkout.holdAnnounce5m);
      }
      if (next <= 60_000 && next > 0 && !announced1mRef.current) {
        announced1mRef.current = true;
        setHoldAnnouncement(pl.checkout.holdAnnounce1m);
      }
      if (next <= 0 && !announcedExpiredRef.current) {
        announcedExpiredRef.current = true;
        setHoldAnnouncement(pl.checkout.holdAnnounceExpired);
        setExpired(true);
        setReservation(null);
      }
    };

    tick();
    const interval = window.setInterval(tick, 1000);
    return () => {
      window.clearInterval(interval);
    };
  }, [reservation, success]);

  function findFieldError(field: string): string | undefined {
    return errors.find((e) => e.field === field)?.message;
  }

  function validateForm(): FieldError[] {
    const next: FieldError[] = [];
    if (fullName.trim().length < 2) {
      next.push({ field: 'fullName', message: pl.checkout.validation.fullName });
    }
    if (!EMAIL_REGEX.test(email.trim())) {
      next.push({ field: 'email', message: pl.checkout.validation.email });
    }
    const normalizedPhone = phone.replace(/[\s-]/g, '');
    if (!POLISH_PHONE_REGEX.test(normalizedPhone)) {
      next.push({ field: 'phone', message: pl.checkout.validation.phone });
    }

    if (shippingMethod === 'inpost_locker') {
      if (!LOCKER_CODE_REGEX.test(lockerCode.trim())) {
        next.push({ field: 'lockerCode', message: pl.checkout.validation.lockerCode });
      }
    } else {
      if (street.trim().length < 3) {
        next.push({ field: 'street', message: pl.checkout.validation.street });
      }
      if (!POSTAL_CODE_REGEX.test(postalCode.trim())) {
        next.push({ field: 'postalCode', message: pl.checkout.validation.postalCode });
      }
      if (city.trim().length < 2) {
        next.push({ field: 'city', message: pl.checkout.validation.city });
      }
    }

    return next;
  }

  async function handleSubmit(event: Event) {
    event.preventDefault();
    if (!reservation || submitting) return;

    setSubmitError('');
    const validationErrors = validateForm();
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      queueMicrotask(() => errorSummaryRef.current?.focus());
      return;
    }
    setErrors([]);
    setSubmitting(true);

    const payload =
      shippingMethod === 'inpost_locker'
        ? {
            fullName: fullName.trim(),
            email: email.trim(),
            phone: phone.trim(),
            shippingMethod: 'inpost_locker' as const,
            shippingData: { lockerCode: lockerCode.trim().toUpperCase() },
          }
        : {
            fullName: fullName.trim(),
            email: email.trim(),
            phone: phone.trim(),
            shippingMethod: 'courier' as const,
            shippingData: {
              street: street.trim(),
              postalCode: postalCode.trim(),
              city: city.trim(),
            },
          };

    try {
      const response = await fetch('/api/v1/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const body = (await response.json()) as {
        error?: {
          code?: string;
          message?: string;
          details?: { issues?: Array<{ path: string; message: string }> };
        };
      } & Partial<CheckoutSuccess>;

      if (response.ok && body.payment && body.summary && body.reservationId) {
        clearCart();
        if (
          body.payment.redirectUrl &&
          body.payment.redirectUrl.startsWith('https://checkout.stripe.com/')
        ) {
          setRedirecting(true);
          window.location.assign(body.payment.redirectUrl);
          return;
        }
        setSuccess({
          reservationId: body.reservationId,
          payment: body.payment,
          summary: body.summary,
          ...(body.order ? { order: body.order } : {}),
        });
        return;
      }

      if (body.error?.code === 'RESERVATION_EXPIRED') {
        setExpired(true);
        setReservation(null);
        setHoldAnnouncement(pl.checkout.holdAnnounceExpired);
        return;
      }

      if (body.error?.code === 'VALIDATION_FAILED' && body.error.details?.issues) {
        const serverErrors = body.error.details.issues.map((issue) => ({
          field: issue.path.replace(/^shippingData\./, ''),
          message: issue.message,
        }));
        setErrors(serverErrors);
        queueMicrotask(() => errorSummaryRef.current?.focus());
        return;
      }

      setSubmitError(body.error?.message ?? pl.cart.errors.generic);
    } catch {
      setSubmitError(pl.cart.errors.network);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRelease() {
    if (releasing) return;
    setReleasing(true);
    try {
      await fetch('/api/v1/reservations/current', {
        method: 'DELETE',
        headers: { Accept: 'application/json' },
      });
      setReservation(null);
      setSuccess(null);
      setExpired(false);
    } catch {
      setSubmitError(pl.cart.errors.network);
    } finally {
      setReleasing(false);
    }
  }

  if (loading) {
    return (
      <div class="surface-raised rounded-[var(--radius-lg)] p-6 sm:p-8">
        <p class="text-sm text-[var(--text-secondary)]">{pl.checkout.loading}</p>
      </div>
    );
  }

  if (success) {
    return (
      <section
        class="surface-raised space-y-5 rounded-[var(--radius-lg)] p-6 sm:p-8"
        data-checkout-success
      >
        <div class="inline-flex rounded-full bg-[var(--status-ok-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-ok-text)]">
          {pl.checkout.successHeading}
        </div>
        <h2 class="text-[var(--text-xl)] font-bold text-[var(--text-primary)]">
          {pl.checkout.successHeading}
        </h2>
        <p class="text-sm text-[var(--text-secondary)]">{pl.checkout.successBody}</p>

        <dl class="grid gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-sm sm:grid-cols-2">
          <div>
            <dt class="text-xs font-medium text-[var(--text-muted)]">
              {pl.checkout.paymentRefLabel}
            </dt>
            <dd class="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
              {success.payment.providerRef}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-[var(--text-muted)]">
              {pl.checkout.reservationIdLabel}
            </dt>
            <dd class="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
              {success.reservationId}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-[var(--text-muted)]">
              {pl.checkout.subtotalLabel}
            </dt>
            <dd class="tabular-nums mt-0.5 font-semibold text-[var(--text-primary)]">
              {formatPln(success.summary.subtotalMinor)}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-[var(--text-muted)]">
              {pl.checkout.shippingLabel}
            </dt>
            <dd class="tabular-nums mt-0.5 font-semibold text-[var(--text-primary)]">
              {formatPln(success.summary.shippingMinor)}
            </dd>
          </div>
          <div class="sm:col-span-2 border-t border-[var(--border-subtle)] pt-3">
            <dt class="text-xs font-medium text-[var(--text-muted)]">{pl.checkout.totalLabel}</dt>
            <dd
              class="tabular-nums mt-0.5 text-[var(--text-lg)] font-bold text-[var(--text-primary)]"
              data-checkout-success-total
            >
              {formatPln(success.summary.totalMinor)}
            </dd>
          </div>
        </dl>

        <div class="flex flex-wrap gap-3">
          {success.order?.statusUrl && (
            <a
              href={success.order.statusUrl}
              data-checkout-order-link
              class="btn-press inline-flex min-h-[44px] items-center justify-center rounded-full bg-[var(--bg-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] no-underline shadow-[var(--shadow-ink)]"
            >
              {success.order.publicNumber} — Zobacz status zamówienia
            </a>
          )}
          <button
            type="button"
            disabled={releasing}
            onClick={() => void handleRelease()}
            class="btn-press inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-semibold text-[var(--text-primary)]"
          >
            {releasing ? pl.checkout.releasing : pl.checkout.releaseTestCta}
          </button>
          <a
            href="/"
            class="btn-press inline-flex min-h-[44px] items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-semibold text-[var(--text-primary)] no-underline"
          >
            {pl.checkout.backToShopCta}
          </a>
        </div>
      </section>
    );
  }

  if (!reservation) {
    return (
      <section
        class="surface-raised space-y-4 rounded-[var(--radius-lg)] p-6 sm:p-8"
        data-checkout-empty={expired ? 'expired' : 'none'}
      >
        <div aria-live="polite" class="sr-only" data-hold-live>
          {holdAnnouncement}
        </div>
        <h2 class="text-[var(--text-xl)] font-bold text-[var(--text-primary)]">
          {expired ? pl.checkout.expiredHeading : pl.checkout.emptyHeading}
        </h2>
        <p class="max-w-[56ch] text-sm text-[var(--text-secondary)]">
          {expired ? pl.checkout.expiredBody : pl.checkout.emptyBody}
        </p>
        <div class="flex flex-wrap gap-3 pt-1">
          <button
            type="button"
            onClick={(event) => openCartDrawer(event.currentTarget)}
            class="btn-press inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-semibold text-[var(--text-primary)]"
          >
            {pl.checkout.openCartCta}
          </button>
          <a
            href="/"
            class="btn-press inline-flex min-h-[44px] items-center justify-center rounded-full bg-[var(--bg-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--text-on-ink)] no-underline shadow-[var(--shadow-ink)]"
          >
            {pl.checkout.backToShopCta}
          </a>
        </div>
      </section>
    );
  }

  const parts = formatCountdownParts(remainingMs);
  const selectedShipping =
    reservation.shippingOptions.find((opt) => opt.method === shippingMethod) ??
    reservation.shippingOptions[0];
  const shippingMinor = selectedShipping?.priceMinor ?? 0;
  const totalMinor = reservation.subtotalMinor + shippingMinor;
  const timerUrgent = remainingMs <= 60_000;

  return (
    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div aria-live="polite" class="sr-only" data-hold-live>
        {holdAnnouncement}
      </div>

      <form
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
        class="surface-raised space-y-6 rounded-[var(--radius-lg)] p-6 sm:p-8"
        data-checkout-form
      >
        <div
          class={[
            'flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border px-4 py-3',
            timerUrgent
              ? 'border-[var(--status-danger-text)]/30 bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)]',
          ].join(' ')}
          data-hold-timer
        >
          <span class="text-sm font-medium">{pl.checkout.holdTimerLabel}</span>
          <div>
            <span class="sr-only">
              {pl.checkout.holdScreenReaderPrefix} {parts.minutes} min {parts.seconds} s
            </span>
            <span
              aria-hidden="true"
              class="tabular-nums min-w-[4.5ch] text-right text-lg font-bold"
              data-hold-digits
            >
              {pad2(parts.minutes)}:{pad2(parts.seconds)}
            </span>
          </div>
        </div>

        {cancelledNotice && (
          <div
            role="status"
            data-checkout-cancelled-notice
            class="rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm text-[var(--text-primary)]"
          >
            {pl.checkout.cancelledNotice}
          </div>
        )}

        <p class="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-sunken)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
          {pl.checkout.testNotice}
        </p>

        {errors.length > 0 && (
          <div
            ref={errorSummaryRef}
            tabIndex={-1}
            role="alert"
            data-checkout-error-summary
            class="space-y-2 rounded-[var(--radius-sm)] border border-[var(--status-danger-text)]/30 bg-[var(--status-danger-bg)] px-4 py-3 text-sm text-[var(--status-danger-text)]"
          >
            <p class="font-semibold">{pl.checkout.errorSummaryHeading}</p>
            <ul class="m-0 list-disc space-y-1 pl-4">
              {errors.map((err) => (
                <li key={`${err.field}-${err.message}`}>
                  <a href={`#checkout-${err.field}`} class="underline underline-offset-2">
                    {err.message}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        {submitError && (
          <div
            role="alert"
            class="rounded-[var(--radius-sm)] border border-[var(--status-danger-text)]/30 bg-[var(--status-danger-bg)] px-4 py-3 text-sm text-[var(--status-danger-text)]"
          >
            {submitError}
          </div>
        )}

        <fieldset class="space-y-4 border-0 p-0">
          <legend class="text-[var(--text-lg)] font-bold text-[var(--text-primary)]">
            {pl.checkout.contactHeading}
          </legend>

          <div class="space-y-1.5">
            <label
              for="checkout-fullName"
              class="block text-sm font-semibold text-[var(--text-primary)]"
            >
              {pl.checkout.fullNameLabel}
            </label>
            <p id="checkout-fullName-hint" class="text-xs text-[var(--text-muted)]">
              {pl.checkout.fullNameHint}
            </p>
            <input
              id="checkout-fullName"
              name="fullName"
              type="text"
              autocomplete="name"
              required
              value={fullName}
              onInput={(e) => setFullName((e.currentTarget as HTMLInputElement).value)}
              aria-invalid={findFieldError('fullName') ? 'true' : undefined}
              aria-describedby={
                findFieldError('fullName')
                  ? 'checkout-fullName-hint checkout-fullName-err'
                  : 'checkout-fullName-hint'
              }
              class="min-h-[44px] w-full rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
            />
            {findFieldError('fullName') && (
              <p
                id="checkout-fullName-err"
                class="text-xs font-medium text-[var(--status-danger-text)]"
              >
                {findFieldError('fullName')}
              </p>
            )}
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <div class="space-y-1.5">
              <label
                for="checkout-email"
                class="block text-sm font-semibold text-[var(--text-primary)]"
              >
                {pl.checkout.emailLabel}
              </label>
              <p id="checkout-email-hint" class="text-xs text-[var(--text-muted)]">
                {pl.checkout.emailHint}
              </p>
              <input
                id="checkout-email"
                name="email"
                type="email"
                inputMode="email"
                autocomplete="email"
                required
                value={email}
                onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
                aria-invalid={findFieldError('email') ? 'true' : undefined}
                aria-describedby={
                  findFieldError('email')
                    ? 'checkout-email-hint checkout-email-err'
                    : 'checkout-email-hint'
                }
                class="min-h-[44px] w-full rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
              />
              {findFieldError('email') && (
                <p
                  id="checkout-email-err"
                  class="text-xs font-medium text-[var(--status-danger-text)]"
                >
                  {findFieldError('email')}
                </p>
              )}
            </div>

            <div class="space-y-1.5">
              <label
                for="checkout-phone"
                class="block text-sm font-semibold text-[var(--text-primary)]"
              >
                {pl.checkout.phoneLabel}
              </label>
              <p id="checkout-phone-hint" class="text-xs text-[var(--text-muted)]">
                {pl.checkout.phoneHint}
              </p>
              <input
                id="checkout-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autocomplete="tel"
                required
                value={phone}
                onInput={(e) => setPhone((e.currentTarget as HTMLInputElement).value)}
                aria-invalid={findFieldError('phone') ? 'true' : undefined}
                aria-describedby={
                  findFieldError('phone')
                    ? 'checkout-phone-hint checkout-phone-err'
                    : 'checkout-phone-hint'
                }
                class="min-h-[44px] w-full rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
              />
              {findFieldError('phone') && (
                <p
                  id="checkout-phone-err"
                  class="text-xs font-medium text-[var(--status-danger-text)]"
                >
                  {findFieldError('phone')}
                </p>
              )}
            </div>
          </div>
        </fieldset>

        <fieldset class="space-y-3 border-t border-[var(--border-subtle)] pt-5">
          <legend class="text-[var(--text-lg)] font-bold text-[var(--text-primary)]">
            {pl.checkout.shippingHeading}
          </legend>

          <div class="grid gap-2.5 sm:grid-cols-2">
            {reservation.shippingOptions.map((option) => {
              const active = option.method === shippingMethod;
              const copy = pl.checkout.methods[option.method];
              return (
                <label
                  key={option.method}
                  data-shipping-option={option.method}
                  class={[
                    'flex min-h-[44px] cursor-pointer items-start justify-between gap-3 rounded-[var(--radius-sm)] border p-3.5 text-sm',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-control)] bg-[var(--bg-surface)] text-[var(--text-secondary)]',
                  ].join(' ')}
                >
                  <span class="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="shippingMethod"
                      value={option.method}
                      checked={active}
                      onChange={() => {
                        setShippingMethod(option.method);
                        setErrors([]);
                      }}
                      class="mt-1 h-4 w-4 accent-[var(--accent)]"
                    />
                    <span>
                      <span class="block font-semibold text-[var(--text-primary)]">
                        {copy.label}
                      </span>
                      <span class="mt-0.5 block text-xs text-[var(--text-secondary)]">
                        {copy.description}
                      </span>
                    </span>
                  </span>
                  <span class="tabular-nums shrink-0 font-bold text-[var(--text-primary)]">
                    {formatPln(option.priceMinor)}
                  </span>
                </label>
              );
            })}
          </div>

          {shippingMethod === 'inpost_locker' ? (
            <div class="space-y-1.5 pt-2">
              <label
                for="checkout-lockerCode"
                class="block text-sm font-semibold text-[var(--text-primary)]"
              >
                {pl.checkout.lockerCodeLabel}
              </label>
              <p id="checkout-lockerCode-hint" class="text-xs text-[var(--text-muted)]">
                {pl.checkout.lockerCodeHint}
              </p>
              <input
                id="checkout-lockerCode"
                name="lockerCode"
                type="text"
                autoCapitalize="characters"
                required
                value={lockerCode}
                onInput={(e) => setLockerCode((e.currentTarget as HTMLInputElement).value)}
                aria-invalid={findFieldError('lockerCode') ? 'true' : undefined}
                aria-describedby={
                  findFieldError('lockerCode')
                    ? 'checkout-lockerCode-hint checkout-lockerCode-err'
                    : 'checkout-lockerCode-hint'
                }
                class="min-h-[44px] w-full max-w-xs rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm uppercase text-[var(--text-primary)]"
              />
              {findFieldError('lockerCode') && (
                <p
                  id="checkout-lockerCode-err"
                  class="text-xs font-medium text-[var(--status-danger-text)]"
                >
                  {findFieldError('lockerCode')}
                </p>
              )}
            </div>
          ) : (
            <div class="grid gap-4 pt-2 sm:grid-cols-2">
              <div class="space-y-1.5 sm:col-span-2">
                <label
                  for="checkout-street"
                  class="block text-sm font-semibold text-[var(--text-primary)]"
                >
                  {pl.checkout.streetLabel}
                </label>
                <input
                  id="checkout-street"
                  name="street"
                  type="text"
                  autocomplete="street-address"
                  required
                  value={street}
                  onInput={(e) => setStreet((e.currentTarget as HTMLInputElement).value)}
                  aria-invalid={findFieldError('street') ? 'true' : undefined}
                  aria-describedby={findFieldError('street') ? 'checkout-street-err' : undefined}
                  class="min-h-[44px] w-full rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
                />
                {findFieldError('street') && (
                  <p
                    id="checkout-street-err"
                    class="text-xs font-medium text-[var(--status-danger-text)]"
                  >
                    {findFieldError('street')}
                  </p>
                )}
              </div>

              <div class="space-y-1.5">
                <label
                  for="checkout-postalCode"
                  class="block text-sm font-semibold text-[var(--text-primary)]"
                >
                  {pl.checkout.postalCodeLabel}
                </label>
                <p id="checkout-postalCode-hint" class="text-xs text-[var(--text-muted)]">
                  {pl.checkout.postalCodeHint}
                </p>
                <input
                  id="checkout-postalCode"
                  name="postalCode"
                  type="text"
                  inputMode="numeric"
                  autocomplete="postal-code"
                  required
                  value={postalCode}
                  onInput={(e) => setPostalCode((e.currentTarget as HTMLInputElement).value)}
                  aria-invalid={findFieldError('postalCode') ? 'true' : undefined}
                  aria-describedby={
                    findFieldError('postalCode')
                      ? 'checkout-postalCode-hint checkout-postalCode-err'
                      : 'checkout-postalCode-hint'
                  }
                  class="min-h-[44px] w-full rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
                />
                {findFieldError('postalCode') && (
                  <p
                    id="checkout-postalCode-err"
                    class="text-xs font-medium text-[var(--status-danger-text)]"
                  >
                    {findFieldError('postalCode')}
                  </p>
                )}
              </div>

              <div class="space-y-1.5">
                <label
                  for="checkout-city"
                  class="block text-sm font-semibold text-[var(--text-primary)]"
                >
                  {pl.checkout.cityLabel}
                </label>
                <input
                  id="checkout-city"
                  name="city"
                  type="text"
                  autocomplete="address-level2"
                  required
                  value={city}
                  onInput={(e) => setCity((e.currentTarget as HTMLInputElement).value)}
                  aria-invalid={findFieldError('city') ? 'true' : undefined}
                  aria-describedby={findFieldError('city') ? 'checkout-city-err' : undefined}
                  class="min-h-[44px] w-full rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
                />
                {findFieldError('city') && (
                  <p
                    id="checkout-city-err"
                    class="text-xs font-medium text-[var(--status-danger-text)]"
                  >
                    {findFieldError('city')}
                  </p>
                )}
              </div>
            </div>
          )}
        </fieldset>

        <div class="flex flex-wrap items-center gap-3 border-t border-[var(--border-subtle)] pt-5">
          <button
            type="submit"
            disabled={submitting || redirecting}
            data-checkout-pay-btn
            class="btn-press inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center rounded-full border border-transparent bg-[var(--bg-ink)] px-6 py-3 text-sm font-semibold text-[var(--text-on-ink)] shadow-[var(--shadow-ink)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {redirecting
              ? pl.checkout.redirectingToPayment
              : submitting
                ? pl.checkout.paying
                : `${pl.checkout.payCta} — ${formatPln(totalMinor)}`}
          </button>
          <button
            type="button"
            disabled={releasing}
            onClick={() => void handleRelease()}
            data-checkout-release-btn
            class="btn-press inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-semibold text-[var(--text-primary)]"
          >
            {releasing ? pl.checkout.releasing : pl.checkout.releaseCta}
          </button>
        </div>
      </form>

      <aside
        aria-label={pl.checkout.summaryHeading}
        class="surface-raised space-y-4 rounded-[var(--radius-lg)] p-5 sm:p-6"
      >
        <h2 class="text-[var(--text-lg)] font-bold text-[var(--text-primary)]">
          {pl.checkout.summaryHeading}
        </h2>
        <ul class="m-0 list-none space-y-3 p-0">
          {reservation.items.map((item) => {
            const meta = catalog?.variants[item.variantId];
            return (
              <li
                key={item.variantId}
                class="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3 text-sm last:border-b-0 last:pb-0"
              >
                <div class="min-w-0">
                  <p class="font-semibold text-[var(--text-primary)]">
                    {meta?.productTitle ?? item.variantId}
                  </p>
                  {meta?.label && <p class="text-xs text-[var(--text-secondary)]">{meta.label}</p>}
                  <p class="tabular-nums text-xs text-[var(--text-muted)]">
                    {item.qty} × {formatPln(item.unitPriceMinor)}
                  </p>
                </div>
                <span class="tabular-nums shrink-0 font-semibold text-[var(--text-primary)]">
                  {formatPln(item.lineTotalMinor)}
                </span>
              </li>
            );
          })}
        </ul>

        <dl class="space-y-2 border-t border-[var(--border-subtle)] pt-3 text-sm">
          <div class="flex justify-between gap-2">
            <dt class="text-[var(--text-secondary)]">{pl.checkout.subtotalLabel}</dt>
            <dd class="tabular-nums font-medium text-[var(--text-primary)]">
              {formatPln(reservation.subtotalMinor)}
            </dd>
          </div>
          <div class="flex justify-between gap-2">
            <dt class="text-[var(--text-secondary)]">
              {pl.checkout.shippingLabel} ({pl.checkout.parcelPrefix} {reservation.maxParcelSize})
            </dt>
            <dd
              class="tabular-nums font-medium text-[var(--text-primary)]"
              data-checkout-shipping-minor
            >
              {formatPln(shippingMinor)}
            </dd>
          </div>
          <div class="flex justify-between gap-2 border-t border-[var(--border-subtle)] pt-2 text-base font-bold">
            <dt class="text-[var(--text-primary)]">{pl.checkout.totalLabel}</dt>
            <dd class="tabular-nums text-[var(--text-primary)]" data-checkout-total-minor>
              {formatPln(totalMinor)}
            </dd>
          </div>
        </dl>
      </aside>
    </div>
  );
}
