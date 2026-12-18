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
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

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
  });
}
