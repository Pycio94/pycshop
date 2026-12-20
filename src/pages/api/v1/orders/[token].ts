import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  enforceOrderStatusRateLimit,
  type WorkersRateLimitBinding,
} from '../../../../lib/adapters/rate-limit';
import { getPublicOrderByToken } from '../../../../lib/domain/orders';
import { ApiError, jsonOk } from '../../../../lib/http/error-format';
import { withApiHandler } from '../../../../lib/http/handler';
import { getClientIp } from '../../../../lib/http/session';
import { parseServerEnv, resolveReservationSecrets } from '../../../../lib/security/env';
import { hashIpDaily } from '../../../../lib/security/hmac';

export const prerender = false;

function readEnv() {
  const raw = env as unknown as Record<string, unknown>;
  return parseServerEnv({
    ENVIRONMENT: env.ENVIRONMENT,
    SENTRY_DSN: raw.SENTRY_DSN,
    SESSION_HMAC_SECRET: raw.SESSION_HMAC_SECRET,
    IP_HMAC_SECRET: raw.IP_HMAC_SECRET,
    TURNSTILE_SECRET_KEY: raw.TURNSTILE_SECRET_KEY,
  });
}

const handleGetOrder = withApiHandler(
  '/api/v1/orders/[token]',
  async ({ request }) => {
    const serverEnv = readEnv();
    const secrets = resolveReservationSecrets(serverEnv);
    const ipHash = await hashIpDaily(secrets.ipHmacSecret, getClientIp(request));
    const rawBindings = env as unknown as Record<string, WorkersRateLimitBinding | undefined>;
    await enforceOrderStatusRateLimit({ ipHash, ipBinding: rawBindings.RL_ORDER_STATUS_IP });

    const parts = new URL(request.url).pathname.split('/');
    const token = parts[parts.length - 1] ?? '';
    const order = await getPublicOrderByToken(env.DB, token);
    if (!order) {
      throw new ApiError('NOT_FOUND', 'Nie znaleziono zamówienia.', 404);
    }

    return jsonOk({ ok: true, order }, { headers: { 'Referrer-Policy': 'no-referrer' } });
  },
  { getEnv: readEnv },
);

export const GET: APIRoute = async ({ request }) => handleGetOrder(request);
