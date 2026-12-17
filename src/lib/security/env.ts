import { z } from 'zod';

const ServerEnvSchema = z.object({
  ENVIRONMENT: z.enum(['local', 'staging', 'production']).default('local'),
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
  });
}
