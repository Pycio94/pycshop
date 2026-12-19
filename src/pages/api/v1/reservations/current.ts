import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getCurrentReservation, releaseSessionHold } from '../../../../lib/domain/inventory';
import { jsonOk } from '../../../../lib/http/error-format';
import { withApiHandler } from '../../../../lib/http/handler';
import { assertSameOrigin, getSessionFromRequest } from '../../../../lib/http/session';
import { parseServerEnv, resolveReservationSecrets } from '../../../../lib/security/env';

export const prerender = false;

function readEnv() {
  return parseServerEnv({
    ENVIRONMENT: env.ENVIRONMENT,
    SENTRY_DSN: (env as unknown as Record<string, unknown>).SENTRY_DSN,
    SESSION_HMAC_SECRET: (env as unknown as Record<string, unknown>).SESSION_HMAC_SECRET,
    IP_HMAC_SECRET: (env as unknown as Record<string, unknown>).IP_HMAC_SECRET,
    TURNSTILE_SECRET_KEY: (env as unknown as Record<string, unknown>).TURNSTILE_SECRET_KEY,
  });
}

const handleGetCurrent = withApiHandler(
  '/api/v1/reservations/current',
  async ({ request }) => {
    const serverEnv = readEnv();
    const secrets = resolveReservationSecrets(serverEnv);
    const nowMs = Date.now();
    const session = await getSessionFromRequest(
      request,
      secrets.sessionHmacSecret,
      serverEnv.ENVIRONMENT,
    );

    if (!session) {
      return jsonOk({ serverNow: nowMs, reservation: null });
    }

    const reservation = await getCurrentReservation(env.DB, session.sessionHash, nowMs);
    return jsonOk({ serverNow: nowMs, reservation });
  },
  { getEnv: readEnv },
);

const handleDeleteCurrent = withApiHandler(
  '/api/v1/reservations/current',
  async ({ request }) => {
    assertSameOrigin(request);
    const serverEnv = readEnv();
    const secrets = resolveReservationSecrets(serverEnv);
    const nowMs = Date.now();
    const session = await getSessionFromRequest(
      request,
      secrets.sessionHmacSecret,
      serverEnv.ENVIRONMENT,
    );

    if (!session) {
      return jsonOk({ ok: true, released: false, serverNow: nowMs });
    }

    const { released } = await releaseSessionHold(env.DB, session.sessionHash, nowMs);
    return jsonOk({ ok: true, released, serverNow: nowMs });
  },
  { getEnv: readEnv },
);

export const GET: APIRoute = async ({ request }) => handleGetCurrent(request);
export const DELETE: APIRoute = async ({ request }) => handleDeleteCurrent(request);
