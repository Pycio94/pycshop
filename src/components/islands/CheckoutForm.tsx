import { useEffect, useRef, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import type { StaticDisplayCatalog } from '../../lib/cms/queries';
import { clearCart, openCartDrawer } from '../../lib/client/cart-store';
import {
  formatCountdownParts,
  getServerNowMs,
  updateServerClock,
} from '../../lib/client/server-clock';
import {
  FALLBACK_LOCKER_PRESETS,
  getInPostGeowidgetToken,
  loadInPostGeowidgetAssets,
  normalizeInPostPoint,
  type SelectedLockerPoint,
} from '../../lib/adapters/shipping/inpost';
import { formatPln } from '../../lib/domain/money';
import {
  FREE_LOCKER_SHIPPING_THRESHOLD_MINOR,
  PARCEL_SPECS,
  type ParcelSize,
  type ShippingMethod,
  type ShippingOption,
} from '../../lib/domain/shipping';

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
  totalWeightG?: number;
  freeLockerShippingThresholdMinor?: number;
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
const LOCKER_CODE_REGEX = /^[A-Z0-9-]{4,14}$/i;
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
  const [lockerAddress, setLockerAddress] = useState('');
  const [street, setStreet] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [city, setCity] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [mapOpen, setMapOpen] = useState(false);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const mapDialogRef = useRef<HTMLDialogElement>(null);
  const mapTriggerRef = useRef<HTMLButtonElement>(null);
  const mapWidgetHostRef = useRef<HTMLDivElement>(null);
  const geowidgetToken = getInPostGeowidgetToken();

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

    if (!acceptedTerms) {
      next.push({ field: 'acceptedTerms', message: pl.checkout.validation.acceptedTerms });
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
            acceptedTerms: true as const,
            shippingMethod: 'inpost_locker' as const,
            shippingData: {
              lockerCode: lockerCode.trim().toUpperCase(),
              ...(lockerAddress.trim() ? { lockerAddress: lockerAddress.trim() } : {}),
            },
          }
        : {
            fullName: fullName.trim(),
            email: email.trim(),
            phone: phone.trim(),
            acceptedTerms: true as const,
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

  function selectLockerPoint(point: SelectedLockerPoint) {
    setLockerCode(point.lockerCode);
    setLockerAddress(point.addressLine);
    setErrors((prev) => prev.filter((e) => e.field !== 'lockerCode'));
    setHoldAnnouncement(`${pl.checkout.mapPickerSelectedPrefix} ${point.lockerCode}`);
    closeMapDialog();
  }

  function openMapDialog() {
    setMapOpen(true);
    setMapError(false);
    const dialog = mapDialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
    if (geowidgetToken && !mapReady) {
      setMapLoading(true);
      void loadInPostGeowidgetAssets().then((ok) => {
        setMapLoading(false);
        if (ok) {
          setMapReady(true);
        } else {
          setMapError(true);
        }
      });
    }
  }

  function closeMapDialog() {
    const dialog = mapDialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
    setMapOpen(false);
    queueMicrotask(() => mapTriggerRef.current?.focus());
  }

  useEffect(() => {
    if (!mapOpen || !mapReady || !geowidgetToken || !mapWidgetHostRef.current) return;
    const host = mapWidgetHostRef.current;
    host.replaceChildren();
    const widget = document.createElement('inpost-geowidget');
    widget.setAttribute('token', geowidgetToken);
    widget.setAttribute('language', 'pl');
    widget.setAttribute('config', 'parcelCollect');
    widget.setAttribute('onpoint', 'onpointselect');
    widget.style.display = 'block';
    widget.style.width = '100%';
    widget.style.height = '100%';
    widget.style.minHeight = '100%';

    let handled = false;
    const processSelection = (rawPoint: unknown) => {
      if (handled) return;
      const normalized = normalizeInPostPoint(rawPoint);
      if (normalized) {
        handled = true;
        selectLockerPoint(normalized);
      }
    };

    const handlePointSelect = (evt: Event) => {
      const payload =
        (evt as CustomEvent).detail ?? (evt as unknown as { details?: unknown }).details;
      processSelection(payload);
    };

    const win = window as Window & { onpointselect?: (point: unknown) => void };
    win.onpointselect = processSelection;
    document.addEventListener('onpointselect', handlePointSelect);
    host.appendChild(widget);

    return () => {
      document.removeEventListener('onpointselect', handlePointSelect);
      if (win.onpointselect === processSelection) {
        delete win.onpointselect;
      }
    };
  }, [mapOpen, mapReady, geowidgetToken]);

  const parts = formatCountdownParts(remainingMs);
  const selectedShipping =
    reservation.shippingOptions.find((opt) => opt.method === shippingMethod) ??
    reservation.shippingOptions[0];
  const shippingMinor = selectedShipping?.priceMinor ?? 0;
  const totalMinor = reservation.subtotalMinor + shippingMinor;
  const timerUrgent = remainingMs <= 60_000;
  const parcelSpec = PARCEL_SPECS[reservation.maxParcelSize] ?? PARCEL_SPECS.A;
  const freeThresholdMinor =
    reservation.freeLockerShippingThresholdMinor ?? FREE_LOCKER_SHIPPING_THRESHOLD_MINOR;
  const missingForFreeMinor = Math.max(0, freeThresholdMinor - reservation.subtotalMinor);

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
                    {option.freeShippingApplied
                      ? pl.checkout.freeShippingLabel
                      : formatPln(option.priceMinor)}
                  </span>
                </label>
              );
            })}
          </div>

          <p
            data-free-shipping-banner
            class="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-secondary)]"
          >
            {missingForFreeMinor === 0
              ? pl.checkout.freeShippingReached
              : `${pl.checkout.freeShippingMissingPrefix} ${formatPln(missingForFreeMinor)} (${pl.checkout.freeShippingHintPrefix} ${formatPln(freeThresholdMinor)}).`}
          </p>

          {shippingMethod === 'inpost_locker' ? (
            <div class="space-y-2 pt-2">
              <label
                for="checkout-lockerCode"
                class="block text-sm font-semibold text-[var(--text-primary)]"
              >
                {pl.checkout.lockerCodeLabel}
              </label>
              <p id="checkout-lockerCode-hint" class="text-xs text-[var(--text-muted)]">
                {pl.checkout.lockerCodeHint}
              </p>
              <div class="flex flex-wrap items-center gap-2.5">
                <input
                  id="checkout-lockerCode"
                  name="lockerCode"
                  type="text"
                  autoCapitalize="characters"
                  required
                  value={lockerCode}
                  onInput={(e) => {
                    setLockerCode((e.currentTarget as HTMLInputElement).value);
                    setLockerAddress('');
                  }}
                  aria-invalid={findFieldError('lockerCode') ? 'true' : undefined}
                  aria-describedby={
                    findFieldError('lockerCode')
                      ? 'checkout-lockerCode-hint checkout-lockerCode-err'
                      : 'checkout-lockerCode-hint'
                  }
                  class="min-h-[44px] w-full max-w-[14rem] rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm uppercase text-[var(--text-primary)]"
                />
                <button
                  ref={mapTriggerRef}
                  type="button"
                  data-inpost-open-btn
                  onClick={openMapDialog}
                  class="btn-press inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)]"
                >
                  {pl.checkout.mapPickerOpenCta}
                </button>
              </div>
              {lockerAddress && (
                <p
                  data-inpost-selected-address
                  class="rounded-[var(--radius-sm)] bg-[var(--status-ok-bg)] px-3 py-1.5 text-xs font-medium text-[var(--status-ok-text)]"
                >
                  {pl.checkout.mapPickerSelectedPrefix}{' '}
                  <span class="font-mono font-bold">{lockerCode.toUpperCase()}</span> —{' '}
                  {lockerAddress}
                </p>
              )}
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

        <div class="space-y-3 border-t border-[var(--border-subtle)] pt-5">
          <p class="rounded-[var(--radius-sm)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
            {pl.checkout.invoiceNote}
          </p>

          <div class="space-y-1.5">
            <label
              for="checkout-acceptedTerms"
              class="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-primary)]"
            >
              <input
                id="checkout-acceptedTerms"
                name="acceptedTerms"
                type="checkbox"
                required
                checked={acceptedTerms}
                onChange={(e) => {
                  const checked = (e.currentTarget as HTMLInputElement).checked;
                  setAcceptedTerms(checked);
                  if (checked) {
                    setErrors((prev) => prev.filter((err) => err.field !== 'acceptedTerms'));
                  }
                }}
                aria-invalid={findFieldError('acceptedTerms') ? 'true' : undefined}
                aria-describedby={
                  findFieldError('acceptedTerms') ? 'checkout-acceptedTerms-err' : undefined
                }
                class="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
              <span>
                {pl.checkout.termsLabelPrefix}{' '}
                <a
                  href="/regulamin"
                  target="_blank"
                  rel="noopener"
                  class="font-semibold underline underline-offset-2"
                >
                  {pl.checkout.termsLinkLabel}
                </a>{' '}
                {pl.checkout.termsAndWord}{' '}
                <a
                  href="/polityka-prywatnosci"
                  target="_blank"
                  rel="noopener"
                  class="font-semibold underline underline-offset-2"
                >
                  {pl.checkout.privacyLinkLabel}
                </a>
                .
              </span>
            </label>
            {findFieldError('acceptedTerms') && (
              <p
                id="checkout-acceptedTerms-err"
                class="text-xs font-medium text-[var(--status-danger-text)]"
              >
                {findFieldError('acceptedTerms')}
              </p>
            )}
          </div>
        </div>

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
              {pl.checkout.shippingLabel} ({pl.checkout.parcelPrefix} {parcelSpec.label})
            </dt>
            <dd
              class="tabular-nums font-medium text-[var(--text-primary)]"
              data-checkout-shipping-minor
            >
              {selectedShipping?.freeShippingApplied
                ? pl.checkout.freeShippingLabel
                : formatPln(shippingMinor)}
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

      <dialog
        ref={mapDialogRef}
        data-inpost-dialog
        aria-labelledby="inpost-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          closeMapDialog();
        }}
        class={[
          'm-auto rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-raised)] backdrop:bg-[#16182e]/50',
          geowidgetToken && !mapError
            ? 'h-[min(88dvh,48rem)] w-[min(96vw,72rem)] max-h-[88dvh] max-w-[96vw] overflow-hidden p-4 sm:p-5'
            : 'w-[min(94vw,42rem)] p-5 sm:p-6',
        ].join(' ')}
      >
        <div
          class={geowidgetToken && !mapError ? 'flex h-full min-h-0 flex-col gap-3' : 'space-y-4'}
        >
          <div class="flex shrink-0 items-center justify-between gap-3">
            <h2 id="inpost-dialog-title" class="text-[var(--text-lg)] font-bold">
              {pl.checkout.mapPickerDialogTitle}
            </h2>
            <button
              type="button"
              onClick={closeMapDialog}
              class="btn-press inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-full border border-[var(--border-control)] bg-[var(--bg-surface)] px-4 py-1.5 text-sm font-semibold text-[var(--text-primary)]"
            >
              {pl.checkout.mapPickerCloseCta}
            </button>
          </div>

          {geowidgetToken && !mapError ? (
            <div class="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              {mapLoading && (
                <p class="p-4 text-sm text-[var(--text-secondary)]">
                  {pl.checkout.mapPickerLoading}
                </p>
              )}
              <div ref={mapWidgetHostRef} class="h-full min-h-0 w-full flex-1" />
            </div>
          ) : (
            <div class="space-y-3">
              <p class="rounded-[var(--radius-sm)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                {mapError ? pl.checkout.mapPickerLoadError : pl.checkout.mapPickerFallbackNote}
              </p>
              <ul class="m-0 list-none space-y-2 p-0">
                {FALLBACK_LOCKER_PRESETS.map((point) => (
                  <li key={point.lockerCode}>
                    <button
                      type="button"
                      data-inpost-preset={point.lockerCode}
                      onClick={() => selectLockerPoint(point)}
                      class="btn-press flex min-h-[44px] w-full cursor-pointer items-start justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-left text-sm hover:border-[var(--accent)]"
                    >
                      <span>
                        <span class="font-mono font-bold text-[var(--text-primary)]">
                          {point.lockerCode}
                        </span>
                        <span class="block text-xs text-[var(--text-secondary)]">
                          {point.addressLine}
                        </span>
                      </span>
                      <span class="text-xs font-medium text-[var(--text-muted)]">{point.city}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </dialog>
    </div>
  );
}
