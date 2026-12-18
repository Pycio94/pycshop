import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { jsonOk } from '../../lib/http/error-format';
import { withApiHandler } from '../../lib/http/handler';
import { checkHealth } from '../../lib/http/health';
import { parseServerEnv } from '../../lib/security/env';

export const prerender = false;

const handleHealth = withApiHandler(
  '/api/health',
  async ({ environment }) => {
    const result = await checkHealth(env.DB, environment);
    return jsonOk(result, { status: result.ok ? 200 : 503 });
  },
  {
    getEnv: () =>
      parseServerEnv({
        ENVIRONMENT: env.ENVIRONMENT,
        SENTRY_DSN: (env as unknown as Record<string, unknown>).SENTRY_DSN,
      }),
  },
);

export const GET: APIRoute = async ({ request }) => handleHealth(request);
