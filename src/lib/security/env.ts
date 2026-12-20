import { z } from 'zod';

const ServerEnvSchema = z.object({
  ENVIRONMENT: z.enum(['local', 'staging', 'production']).default('local'),
  SENTRY_DSN: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine(
      (value) => !value || /^https:\/\/[^@]+@[^/]+\/\d+$/.test(value),
      'SENTRY_DSN must be a valid https Sentry DSN URL.',
    ),
  SESSION_HMAC_SECRET: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  IP_HMAC_SECRET: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  TURNSTILE_SECRET_KEY: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  RESEND_API_KEY: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  EMAIL_FROM: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  SUPPORT_EMAIL: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  OWNER_ALERT_EMAIL: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  OWNER_ALERT_WEBHOOK_URL: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine(
      (value) => !value || /^https:\/\/.+/.test(value),
      'OWNER_ALERT_WEBHOOK_URL must be an https:// URL.',
    ),
  SITE_URL: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine(
      (value) => !value || /^https?:\/\/.+/.test(value),
      'SITE_URL must be a valid http(s):// URL.',
    ),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

export interface ReservationSecrets {
  sessionHmacSecret: string;
  ipHmacSecret: string;
  turnstileSecretKey: string;
}

export interface EmailRuntimeConfig {
  resendApiKey?: string;
  emailFrom: string;
  supportEmail?: string;
  ownerAlertEmail?: string;
  ownerAlertWebhookUrl?: string;
  siteUrl: string;
  unsubscribeSecret: string;
}

const DEV_SESSION_SECRET = 'local-dev-session-hmac-secret-not-for-prod';
const DEV_IP_SECRET = 'local-dev-ip-hmac-secret-not-for-prod';
const TEST_TURNSTILE_PASS_SECRET = '1x00000000000000000000AA';
const DEV_EMAIL_FROM = 'pycshop <noreply@pycshop.local>';
const DEFAULT_STAGING_SITE_URL = 'https://pycshop-staging.krepiec15.workers.dev';

/**
 * Validates server-side runtime bindings and rejects accidental `PUBLIC_` secret exposure.
 */
export function parseServerEnv(rawEnv: Record<string, unknown>): ServerEnv {
  for (const key of Object.keys(rawEnv)) {
    if (key.startsWith('PUBLIC_') && /(SECRET|TOKEN|KEY|PASSWORD)/i.test(key)) {
      throw new Error(`Refusing secret-like PUBLIC_ variable: ${key}`);
    }
  }

  return ServerEnvSchema.parse({
    ENVIRONMENT: rawEnv.ENVIRONMENT,
    SENTRY_DSN: rawEnv.SENTRY_DSN,
    SESSION_HMAC_SECRET: rawEnv.SESSION_HMAC_SECRET,
    IP_HMAC_SECRET: rawEnv.IP_HMAC_SECRET,
    TURNSTILE_SECRET_KEY: rawEnv.TURNSTILE_SECRET_KEY,
    RESEND_API_KEY: rawEnv.RESEND_API_KEY,
    EMAIL_FROM: rawEnv.EMAIL_FROM,
    SUPPORT_EMAIL: rawEnv.SUPPORT_EMAIL,
    OWNER_ALERT_EMAIL: rawEnv.OWNER_ALERT_EMAIL,
    OWNER_ALERT_WEBHOOK_URL: rawEnv.OWNER_ALERT_WEBHOOK_URL,
    SITE_URL: rawEnv.SITE_URL,
  });
}

/**
 * Resolves secrets needed for reservations. Fails closed in production; uses dev/test defaults locally & on staging.
 */
export function resolveReservationSecrets(serverEnv: ServerEnv): ReservationSecrets {
  if (serverEnv.ENVIRONMENT === 'production') {
    if (
      !serverEnv.SESSION_HMAC_SECRET ||
      !serverEnv.IP_HMAC_SECRET ||
      !serverEnv.TURNSTILE_SECRET_KEY
    ) {
      throw new Error(
        'Missing required production secrets (SESSION_HMAC_SECRET, IP_HMAC_SECRET, TURNSTILE_SECRET_KEY).',
      );
    }
    return {
      sessionHmacSecret: serverEnv.SESSION_HMAC_SECRET,
      ipHmacSecret: serverEnv.IP_HMAC_SECRET,
      turnstileSecretKey: serverEnv.TURNSTILE_SECRET_KEY,
    };
  }

  return {
    sessionHmacSecret: serverEnv.SESSION_HMAC_SECRET ?? DEV_SESSION_SECRET,
    ipHmacSecret: serverEnv.IP_HMAC_SECRET ?? DEV_IP_SECRET,
    turnstileSecretKey: serverEnv.TURNSTILE_SECRET_KEY ?? TEST_TURNSTILE_PASS_SECRET,
  };
}

/**
 * Resolves email and waitlist token signing config. Fails closed in production when secrets are missing.
 */
export function resolveEmailConfig(serverEnv: ServerEnv): EmailRuntimeConfig {
  if (serverEnv.ENVIRONMENT === 'production') {
    if (!serverEnv.SESSION_HMAC_SECRET || !serverEnv.EMAIL_FROM || !serverEnv.SITE_URL) {
      throw new Error(
        'Missing required production email config (SESSION_HMAC_SECRET, EMAIL_FROM, SITE_URL).',
      );
    }
    return {
      resendApiKey: serverEnv.RESEND_API_KEY,
      emailFrom: serverEnv.EMAIL_FROM,
      supportEmail: serverEnv.SUPPORT_EMAIL,
      ownerAlertEmail: serverEnv.OWNER_ALERT_EMAIL,
      ownerAlertWebhookUrl: serverEnv.OWNER_ALERT_WEBHOOK_URL,
      siteUrl: serverEnv.SITE_URL.replace(/\/+$/, ''),
      unsubscribeSecret: serverEnv.SESSION_HMAC_SECRET,
    };
  }

  return {
    resendApiKey: serverEnv.RESEND_API_KEY,
    emailFrom: serverEnv.EMAIL_FROM ?? DEV_EMAIL_FROM,
    supportEmail: serverEnv.SUPPORT_EMAIL,
    ownerAlertEmail: serverEnv.OWNER_ALERT_EMAIL,
    ownerAlertWebhookUrl: serverEnv.OWNER_ALERT_WEBHOOK_URL,
    siteUrl: (serverEnv.SITE_URL ?? DEFAULT_STAGING_SITE_URL).replace(/\/+$/, ''),
    unsubscribeSecret: serverEnv.SESSION_HMAC_SECRET ?? DEV_SESSION_SECRET,
  };
}
