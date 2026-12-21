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
  ACCESS_TEAM_DOMAIN: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value.replace(/\/+$/, '') : undefined))
    .refine(
      (value) => !value || /^https:\/\/.+/.test(value),
      'ACCESS_TEAM_DOMAIN must be an https:// URL.',
    ),
  ACCESS_AUD: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  ADMIN_EMAILS: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  ADMIN_DEV_EMAIL: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value.toLowerCase() : undefined)),
  GITHUB_DISPATCH_TOKEN: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  GITHUB_REPO: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  STRIPE_SECRET_KEY: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine(
      (value) => !value || /^sk_(test|live)_[A-Za-z0-9]+$/.test(value),
      'STRIPE_SECRET_KEY must start with sk_test_ or sk_live_.',
    ),
  STRIPE_WEBHOOK_SECRET: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine(
      (value) => !value || /^whsec_[A-Za-z0-9]+$/.test(value),
      'STRIPE_WEBHOOK_SECRET must start with whsec_.',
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

export interface AdminRuntimeConfig {
  environment: ServerEnv['ENVIRONMENT'];
  accessTeamDomain?: string;
  accessAud?: string;
  adminEmails: Set<string>;
  adminDevEmail?: string;
  csrfSecret: string;
  githubDispatchToken?: string;
  githubRepo: string;
}

export type PaymentRuntimeConfig =
  | {
      provider: 'stripe';
      secretKey: string;
      webhookSecret: string;
      mode: 'live' | 'test';
    }
  | {
      provider: 'fake';
      mode: 'test';
    };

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
    ACCESS_TEAM_DOMAIN: rawEnv.ACCESS_TEAM_DOMAIN,
    ACCESS_AUD: rawEnv.ACCESS_AUD,
    ADMIN_EMAILS: rawEnv.ADMIN_EMAILS,
    ADMIN_DEV_EMAIL: rawEnv.ADMIN_DEV_EMAIL,
    GITHUB_DISPATCH_TOKEN: rawEnv.GITHUB_DISPATCH_TOKEN,
    GITHUB_REPO: rawEnv.GITHUB_REPO,
    STRIPE_SECRET_KEY: rawEnv.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: rawEnv.STRIPE_WEBHOOK_SECRET,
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
    if (serverEnv.SESSION_HMAC_SECRET.length < 32 || serverEnv.IP_HMAC_SECRET.length < 32) {
      throw new Error(
        'Production HMAC secrets (SESSION_HMAC_SECRET, IP_HMAC_SECRET) must be at least 32 characters.',
      );
    }
    if (serverEnv.SESSION_HMAC_SECRET === serverEnv.IP_HMAC_SECRET) {
      throw new Error(
        'Production SESSION_HMAC_SECRET and IP_HMAC_SECRET must be distinct values for key separation.',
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

/**
 * Resolves Cloudflare Access & admin operations config.
 * `adminDevEmail` is ignored outside `local` environment (enforced by `admin-auth.ts`).
 */
export function resolveAdminConfig(serverEnv: ServerEnv): AdminRuntimeConfig {
  const adminEmails = new Set(
    (serverEnv.ADMIN_EMAILS ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );

  if (serverEnv.ENVIRONMENT === 'production' && !serverEnv.SESSION_HMAC_SECRET) {
    throw new Error('Missing required production secret (SESSION_HMAC_SECRET) for admin CSRF.');
  }

  return {
    environment: serverEnv.ENVIRONMENT,
    accessTeamDomain: serverEnv.ACCESS_TEAM_DOMAIN,
    accessAud: serverEnv.ACCESS_AUD,
    adminEmails,
    adminDevEmail: serverEnv.ENVIRONMENT === 'local' ? serverEnv.ADMIN_DEV_EMAIL : undefined,
    csrfSecret: serverEnv.SESSION_HMAC_SECRET ?? DEV_SESSION_SECRET,
    githubDispatchToken: serverEnv.GITHUB_DISPATCH_TOKEN,
    githubRepo: serverEnv.GITHUB_REPO ?? 'Pycio94/pycshop',
  };
}

/**
 * Resolves payment provider config.
 * - `production`: requires live `sk_live_` key + `whsec_` webhook secret (fails closed).
 * - `staging`: refuses `sk_live_` keys to prevent accidental real charges; uses Stripe test mode if configured, else `fake`.
 * - `local`: uses Stripe if both keys are set, else `fake`.
 */
export function resolvePaymentConfig(serverEnv: ServerEnv): PaymentRuntimeConfig {
  const { STRIPE_SECRET_KEY: secretKey, STRIPE_WEBHOOK_SECRET: webhookSecret } = serverEnv;

  if (serverEnv.ENVIRONMENT === 'production') {
    if (!secretKey || !secretKey.startsWith('sk_live_') || !webhookSecret) {
      throw new Error(
        'Missing or invalid production Stripe config (sk_live_ STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET required).',
      );
    }
    return {
      provider: 'stripe',
      secretKey,
      webhookSecret,
      mode: 'live',
    };
  }

  if (serverEnv.ENVIRONMENT === 'staging' && secretKey?.startsWith('sk_live_')) {
    throw new Error('Refusing sk_live_ STRIPE_SECRET_KEY in staging environment.');
  }

  if (secretKey && webhookSecret) {
    return {
      provider: 'stripe',
      secretKey,
      webhookSecret,
      mode: secretKey.startsWith('sk_live_') ? 'live' : 'test',
    };
  }

  return {
    provider: 'fake',
    mode: 'test',
  };
}
