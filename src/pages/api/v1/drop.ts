import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { withEdgeCache } from '../../../lib/http/cache';
import { queryCurrentDropSnapshot } from '../../../lib/http/drop-queries';
import { withApiHandler } from '../../../lib/http/handler';
import { parseServerEnv } from '../../../lib/security/env';

export const prerender = false;

const handleGetDrop = withApiHandler(
  '/api/v1/drop',
  async ({ request }) =>
    withEdgeCache(request, 5, async () => {
      const snapshot = await queryCurrentDropSnapshot(env.DB);
      return {
        body: snapshot.dropPayload,
        status: 200,
        cacheTtlSec: snapshot.cacheMaxAgeSec,
      };
    }),
  {
    getEnv: () =>
      parseServerEnv({
        ENVIRONMENT: env.ENVIRONMENT,
        SENTRY_DSN: (env as unknown as Record<string, unknown>).SENTRY_DSN,
      }),
  },
);

export const GET: APIRoute = async ({ request }) => handleGetDrop(request);
