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
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

export interface ReservationSecrets {
  sessionHmacSecret: string;
  ipHmacSecret: string;
  turnstileSecretKey: string;
}

const DEV_SESSION_SECRET = 'local-dev-session-hmac-secret-not-for-prod';
const DEV_IP_SECRET = 'local-dev-ip-hmac-secret-not-for-prod';
const TEST_TURNSTILE_PASS_SECRET = '1x00000000000000000000AA';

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
