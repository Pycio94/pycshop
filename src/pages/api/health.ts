import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { checkHealth } from '../../lib/http/health';
import { parseServerEnv } from '../../lib/security/env';

export const prerender = false;

export const GET: APIRoute = async () => {
  const serverEnv = parseServerEnv({ ENVIRONMENT: env.ENVIRONMENT });
  const result = await checkHealth(env.DB, serverEnv.ENVIRONMENT);

  return new Response(JSON.stringify(result), {
    status: result.ok ? 200 : 503,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};
