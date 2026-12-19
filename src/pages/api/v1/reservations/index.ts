import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  enforceReservationRateLimits,
  type WorkersRateLimitBinding,
} from '../../../../lib/adapters/rate-limit';
import { verifyTurnstileToken } from '../../../../lib/adapters/turnstile';
import { reserveStock } from '../../../../lib/domain/inventory';
import { ApiError, jsonOk } from '../../../../lib/http/error-format';
import { withApiHandler } from '../../../../lib/http/handler';
import {
  assertSameOrigin,
  getClientIp,
  getOrCreateSession,
  readJsonBodyLimited,
} from '../../../../lib/http/session';
import { parseServerEnv, resolveReservationSecrets } from '../../../../lib/security/env';
import { hashIpDaily } from '../../../../lib/security/hmac';

export const prerender = false;

const handlePostReservation = withApiHandler(
  '/api/v1/reservations',
  async ({ request, environment }) => {
    assertSameOrigin(request);

    const serverEnv = parseServerEnv({
      ENVIRONMENT: environment,
      SENTRY_DSN: (env as unknown as Record<string, unknown>).SENTRY_DSN,
      SESSION_HMAC_SECRET: (env as unknown as Record<string, unknown>).SESSION_HMAC_SECRET,
      IP_HMAC_SECRET: (env as unknown as Record<string, unknown>).IP_HMAC_SECRET,
      TURNSTILE_SECRET_KEY: (env as unknown as Record<string, unknown>).TURNSTILE_SECRET_KEY,
    });
    const secrets = resolveReservationSecrets(serverEnv);

    const body = await readJsonBodyLimited(request, 8192);
    const session = await getOrCreateSession(
      request,
      secrets.sessionHmacSecret,
      serverEnv.ENVIRONMENT,
    );
    const ip = getClientIp(request);
    const ipHash = await hashIpDaily(secrets.ipHmacSecret, ip);

    const rawBindings = env as unknown as Record<string, WorkersRateLimitBinding | undefined>;
    await enforceReservationRateLimits({
      ipHash,
      sessionHash: session.sessionHash,
      ipBinding: rawBindings.RL_RESERVE_IP,
      sessionBinding: rawBindings.RL_RESERVE_SESSION,
    });

    const turnstileToken =
      typeof (body as { turnstileToken?: unknown } | null)?.turnstileToken === 'string'
        ? (body as { turnstileToken: string }).turnstileToken
        : undefined;

    const turnstile = await verifyTurnstileToken({
      secretKey: secrets.turnstileSecretKey,
      token: turnstileToken,
      remoteIp: ip,
      environment: serverEnv.ENVIRONMENT,
    });
    if (!turnstile.ok) {
      throw new ApiError(
        'BOT_CHECK_FAILED',
        'Weryfikacja antybotowa nie powiodła się. Spróbuj ponownie.',
        403,
        { errorCodes: turnstile.errorCodes },
      );
    }

    const idempotencyKey = request.headers.get('idempotency-key');
    const result = await reserveStock(env.DB, {
      sessionHash: session.sessionHash,
      ipHash,
      idempotencyKey,
      input: body,
    });

    const headers: Record<string, string> = {};
    if (session.setCookieHeader) {
      headers['Set-Cookie'] = session.setCookieHeader;
    }

    return jsonOk(result, {
      status: result.idempotentReplay ? 200 : 201,
      headers,
    });
  },
  {
    getEnv: () =>
      parseServerEnv({
        ENVIRONMENT: env.ENVIRONMENT,
        SENTRY_DSN: (env as unknown as Record<string, unknown>).SENTRY_DSN,
      }),
  },
);

export const POST: APIRoute = async ({ request }) => handlePostReservation(request);
