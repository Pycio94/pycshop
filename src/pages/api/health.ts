import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  enforceHealthRateLimit,
  type WorkersRateLimitBinding,
} from '../../lib/adapters/rate-limit';
import { jsonOk } from '../../lib/http/error-format';
import { withApiHandler } from '../../lib/http/handler';
import { checkHealth } from '../../lib/http/health';
import { getClientIp } from '../../lib/http/session';
import { parseServerEnv, resolveReservationSecrets } from '../../lib/security/env';
import { hashIpDaily } from '../../lib/security/hmac';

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

const handleHealth = withApiHandler(
  '/api/health',
  async ({ request, environment }) => {
    const serverEnv = readEnv();
    const rawBindings = env as unknown as Record<string, WorkersRateLimitBinding | undefined>;
    const ip = getClientIp(request);

    // Avoid failing health checks if secrets are intentionally unconfigured outside production.
    const ipSecret =
      serverEnv.ENVIRONMENT === 'production'
        ? resolveReservationSecrets(serverEnv).ipHmacSecret
        : (serverEnv.IP_HMAC_SECRET ?? 'local-dev-ip-hmac-secret-not-for-prod');
    const ipHash = await hashIpDaily(ipSecret, ip);
    await enforceHealthRateLimit({ ipHash, ipBinding: rawBindings.RL_HEALTH_IP });

    const result = await checkHealth(env.DB, environment);
    return jsonOk(result, { status: result.ok ? 200 : 503 });
  },
  { getEnv: readEnv },
);

export const GET: APIRoute = async ({ request }) => handleHealth(request);
