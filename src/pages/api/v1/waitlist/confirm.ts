import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { confirmWaitlistSubscription } from '../../../../lib/domain/waitlist';
import { ApiError, jsonOk } from '../../../../lib/http/error-format';
import { withApiHandler } from '../../../../lib/http/handler';
import { assertSameOrigin, readJsonBodyLimited } from '../../../../lib/http/session';
import { parseServerEnv } from '../../../../lib/security/env';

export const prerender = false;

const ConfirmSchema = z
  .object({
    token: z.string().trim().min(16).max(128),
  })
  .strict();

function readEnv() {
  const raw = env as unknown as Record<string, unknown>;
  return parseServerEnv({
    ENVIRONMENT: env.ENVIRONMENT,
    SENTRY_DSN: raw.SENTRY_DSN,
  });
}

const handleConfirm = withApiHandler(
  '/api/v1/waitlist/confirm',
  async ({ request }) => {
    assertSameOrigin(request);

    const body = await readJsonBodyLimited(request, 8192);
    const parsed = ConfirmSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(
        'VALIDATION_FAILED',
        'Link potwierdzający jest nieprawidłowy lub wygasł.',
        400,
      );
    }

    const result = await confirmWaitlistSubscription(env.DB, {
      token: parsed.data.token,
    });

    return jsonOk(result);
  },
  { getEnv: readEnv },
);

export const POST: APIRoute = async ({ request }) => handleConfirm(request);
