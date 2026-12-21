import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { createPaymentProvider } from '../../../lib/adapters/payments';
import { createOrderFromHold, processPaymentWebhookEvent } from '../../../lib/domain/orders';
import { ApiError, jsonOk } from '../../../lib/http/error-format';
import { withApiHandler } from '../../../lib/http/handler';
import {
  assertSameOrigin,
  getSessionFromRequest,
  readJsonBodyLimited,
} from '../../../lib/http/session';
import {
  parseServerEnv,
  resolveEmailConfig,
  resolveReservationSecrets,
} from '../../../lib/security/env';

export const prerender = false;

const POLISH_PHONE_REGEX = /^(\+48)?\d{9}$/;
const LOCKER_CODE_REGEX = /^[A-Z0-9-]{4,14}$/i;
const POSTAL_CODE_REGEX = /^\d{2}-\d{3}$/;

const LockerShippingDataSchema = z
  .object({
    lockerCode: z
      .string()
      .trim()
      .transform((value) => value.toUpperCase())
      .refine((value) => LOCKER_CODE_REGEX.test(value), {
        message: 'Podaj poprawny kod Paczkomatu (np. WAW01A).',
      }),
    lockerAddress: z
      .string()
      .trim()
      .max(200)
      .optional()
      .transform((value) => (value ? value : undefined)),
  })
  .strict();

const CourierShippingDataSchema = z
  .object({
    street: z.string().trim().min(3, 'Podaj ulicę i numer.').max(120),
    postalCode: z
      .string()
      .trim()
      .refine((value) => POSTAL_CODE_REGEX.test(value), {
        message: 'Podaj kod pocztowy w formacie 00-000.',
      }),
    city: z.string().trim().min(2, 'Podaj nazwę miejscowości.').max(80),
  })
  .strict();

const CheckoutBaseFields = {
  fullName: z.string().trim().min(2, 'Podaj imię i nazwisko.').max(120),
  email: z
    .string()
    .trim()
    .max(160)
    .pipe(z.email('Podaj poprawny adres e-mail.'))
    .transform((value) => value.toLowerCase()),
  phone: z
    .string()
    .trim()
    .transform((value) => value.replace(/[\s-]/g, ''))
    .refine((value) => POLISH_PHONE_REGEX.test(value), {
      message: 'Podaj 9-cyfrowy numer telefonu (opcjonalnie z +48).',
    }),
  acceptedTerms: z.literal(true, {
    message: 'Zaakceptuj Regulamin i Politykę prywatności przed złożeniem zamówienia.',
  }),
};

export const CheckoutInputSchema = z.discriminatedUnion('shippingMethod', [
  z
    .object({
      ...CheckoutBaseFields,
      shippingMethod: z.literal('inpost_locker'),
      shippingData: LockerShippingDataSchema,
    })
    .strict(),
  z
    .object({
      ...CheckoutBaseFields,
      shippingMethod: z.literal('courier'),
      shippingData: CourierShippingDataSchema,
    })
    .strict(),
]);

export type CheckoutInput = z.infer<typeof CheckoutInputSchema>;

function readEnv() {
  const raw = env as unknown as Record<string, unknown>;
  return parseServerEnv({
    ENVIRONMENT: env.ENVIRONMENT,
    SENTRY_DSN: raw.SENTRY_DSN,
    SESSION_HMAC_SECRET: raw.SESSION_HMAC_SECRET,
    IP_HMAC_SECRET: raw.IP_HMAC_SECRET,
    TURNSTILE_SECRET_KEY: raw.TURNSTILE_SECRET_KEY,
    RESEND_API_KEY: raw.RESEND_API_KEY,
    EMAIL_FROM: raw.EMAIL_FROM,
    OWNER_ALERT_EMAIL: raw.OWNER_ALERT_EMAIL,
    SITE_URL: raw.SITE_URL,
    STRIPE_SECRET_KEY: raw.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: raw.STRIPE_WEBHOOK_SECRET,
  });
}

const handlePostCheckout = withApiHandler(
  '/api/v1/checkout',
  async ({ request }) => {
    assertSameOrigin(request);

    const serverEnv = readEnv();
    const { provider: paymentProvider, providerName } = createPaymentProvider(serverEnv);

    const body = await readJsonBodyLimited(request, 8192);
    const parsed = CheckoutInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError('VALIDATION_FAILED', 'Sprawdź poprawność danych w formularzu.', 400, {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    const secrets = resolveReservationSecrets(serverEnv);
    const nowMs = Date.now();
    const session = await getSessionFromRequest(
      request,
      secrets.sessionHmacSecret,
      serverEnv.ENVIRONMENT,
    );

    if (!session) {
      throw new ApiError(
        'RESERVATION_EXPIRED',
        'Twoja rezerwacja wygasła. Dodaj produkty ponownie.',
        409,
        { serverNow: nowMs },
      );
    }

    const emailCfg = resolveEmailConfig(serverEnv);

    const created = await createOrderFromHold(env.DB, {
      sessionHash: session.sessionHash,
      input: parsed.data,
      paymentProvider,
      siteUrl: emailCfg.siteUrl,
      nowMs,
    });

    let finalStatus = created.status;
    // In local/staging fallback mode (no Stripe secrets), simulate the immediate webhook.
    if (providerName === 'fake') {
      const webhook = await processPaymentWebhookEvent(env.DB, {
        provider: created.payment.provider,
        event: {
          eventId: `fake_evt_${created.payment.providerRef}_${created.orderId}`,
          type: 'payment.succeeded',
          providerRef: created.payment.providerRef,
          amountMinor: created.summary.totalMinor,
          currency: 'PLN',
        },
        siteUrl: emailCfg.siteUrl,
        ownerAlertEmail: emailCfg.ownerAlertEmail,
        statusTokenForEmail: created.accessToken,
        nowMs,
      });

      finalStatus =
        webhook.outcome === 'paid' || webhook.outcome === 'late_paid_reacquired'
          ? 'paid'
          : webhook.outcome === 'refund_required'
            ? 'refund_required'
            : created.status;
    }

    return jsonOk({
      ok: true,
      serverNow: nowMs,
      reservationId: created.reservationId,
      payment: created.payment,
      summary: created.summary,
      order: {
        id: created.orderId,
        publicNumber: created.publicNumber,
        status: finalStatus,
        statusUrl: created.statusUrl,
      },
    });
  },
  { getEnv: readEnv },
);

export const POST: APIRoute = async ({ request }) => handlePostCheckout(request);
