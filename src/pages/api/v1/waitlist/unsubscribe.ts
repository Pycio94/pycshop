import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { unsubscribeWaitlistSubscription } from '../../../../lib/domain/waitlist';
import { ApiError, jsonOk } from '../../../../lib/http/error-format';
import { withApiHandler } from '../../../../lib/http/handler';
import { assertSameOrigin, readJsonBodyLimited } from '../../../../lib/http/session';
import { parseServerEnv, resolveEmailConfig } from '../../../../lib/security/env';

export const prerender = false;

const UnsubscribeSchema = z
  .object({
    token: z.string().trim().min(16).max(200),
  })
  .strict();

function readEnv() {
  const raw = env as unknown as Record<string, unknown>;
  return parseServerEnv({
    ENVIRONMENT: env.ENVIRONMENT,
    SENTRY_DSN: raw.SENTRY_DSN,
    SESSION_HMAC_SECRET: raw.SESSION_HMAC_SECRET,
    EMAIL_FROM: raw.EMAIL_FROM,
    SITE_URL: raw.SITE_URL,
  });
}

async function readFormBodyLimited(request: Request, maxBytes = 8192): Promise<URLSearchParams> {
  const raw = await request.text();
  if (raw.length > maxBytes) {
    throw new ApiError('VALIDATION_FAILED', 'Żądanie jest zbyt duże.', 413);
  }
  return new URLSearchParams(raw);
}

const handleUnsubscribe = withApiHandler(
  '/api/v1/waitlist/unsubscribe',
  async ({ request }) => {
    const serverEnv = readEnv();
    const emailCfg = resolveEmailConfig(serverEnv);
    const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';

    let token: string;
    if (contentType.includes('application/x-www-form-urlencoded')) {
      // RFC 8058 one-click unsubscribe POST sent by mail clients (no browser Origin header).
      // Protected by the unforgeable HMAC-signed token.
      const form = await readFormBodyLimited(request, 8192);
      const url = new URL(request.url);
      token = (form.get('token') ?? url.searchParams.get('token') ?? '').trim();
    } else {
      assertSameOrigin(request);
      const body = await readJsonBodyLimited(request, 8192);
      const parsed = UnsubscribeSchema.safeParse(body);
      if (!parsed.success) {
        throw new ApiError('VALIDATION_FAILED', 'Link wypisu jest nieprawidłowy.', 400);
      }
      token = parsed.data.token;
    }

    if (token.length < 16 || token.length > 200) {
      throw new ApiError('VALIDATION_FAILED', 'Link wypisu jest nieprawidłowy.', 400);
    }

    const result = await unsubscribeWaitlistSubscription(env.DB, {
      token,
      unsubscribeSecret: emailCfg.unsubscribeSecret,
    });

    return jsonOk(result);
  },
  { getEnv: readEnv },
);

export const POST: APIRoute = async ({ request }) => handleUnsubscribe(request);
