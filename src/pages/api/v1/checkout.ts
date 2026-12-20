import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { FakePaymentProvider } from '../../../lib/adapters/payments/fake';
import { getCurrentReservation } from '../../../lib/domain/inventory';
import { getShippingOption } from '../../../lib/domain/shipping';
import { ApiError, jsonOk } from '../../../lib/http/error-format';
import { withApiHandler } from '../../../lib/http/handler';
import {
  assertSameOrigin,
  getSessionFromRequest,
  readJsonBodyLimited,
} from '../../../lib/http/session';
import { parseServerEnv, resolveReservationSecrets } from '../../../lib/security/env';

export const prerender = false;

const POLISH_PHONE_REGEX = /^(\+48)?\d{9}$/;
const LOCKER_CODE_REGEX = /^[A-Z]{3}[0-9A-Z]{2,5}$/i;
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
    .email('Podaj poprawny adres e-mail.')
    .transform((value) => value.toLowerCase()),
  phone: z
    .string()
    .trim()
    .transform((value) => value.replace(/[\s-]/g, ''))
    .refine((value) => POLISH_PHONE_REGEX.test(value), {
      message: 'Podaj 9-cyfrowy numer telefonu (opcjonalnie z +48).',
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
  return parseServerEnv({
    ENVIRONMENT: env.ENVIRONMENT,
    SENTRY_DSN: (env as unknown as Record<string, unknown>).SENTRY_DSN,
    SESSION_HMAC_SECRET: (env as unknown as Record<string, unknown>).SESSION_HMAC_SECRET,
    IP_HMAC_SECRET: (env as unknown as Record<string, unknown>).IP_HMAC_SECRET,
    TURNSTILE_SECRET_KEY: (env as unknown as Record<string, unknown>).TURNSTILE_SECRET_KEY,
  });
}

const handlePostCheckout = withApiHandler(
  '/api/v1/checkout',
  async ({ request }) => {
    assertSameOrigin(request);

    const serverEnv = readEnv();
    if (serverEnv.ENVIRONMENT === 'production') {
      throw new ApiError('INTERNAL', 'Płatności nie są jeszcze aktywne.', 503);
    }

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

    const reservation = await getCurrentReservation(env.DB, session.sessionHash, nowMs);
    if (!reservation) {
      throw new ApiError(
        'RESERVATION_EXPIRED',
        'Twoja rezerwacja wygasła. Dodaj produkty ponownie.',
        409,
        { serverNow: nowMs },
      );
    }

    const data = parsed.data;
    const shippingOption = getShippingOption(data.shippingMethod, reservation.maxParcelSize);
    const totalMinor = reservation.subtotalMinor + shippingOption.priceMinor;

    const paymentProvider = new FakePaymentProvider(serverEnv.ENVIRONMENT);
    const payment = await paymentProvider.createPayment({
      reservationId: reservation.id,
      amountMinor: totalMinor,
      currency: 'PLN',
      customerEmail: data.email,
      customerName: data.fullName,
      description: `pycshop test checkout ${reservation.id}`,
    });

    return jsonOk({
      ok: true,
      serverNow: nowMs,
      reservationId: reservation.id,
      payment,
      summary: {
        items: reservation.items,
        subtotalMinor: reservation.subtotalMinor,
        shippingMethod: data.shippingMethod,
        shippingMinor: shippingOption.priceMinor,
        totalMinor,
        currency: 'PLN',
      },
    });
  },
  { getEnv: readEnv },
);

export const POST: APIRoute = async ({ request }) => handlePostCheckout(request);
