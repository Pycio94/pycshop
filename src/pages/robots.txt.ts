import type { APIRoute } from 'astro';
import { buildRobotsTxt } from '../lib/seo/structured-data';

export const prerender = true;

export const GET: APIRoute = ({ site }) => {
  const siteUrl = site?.toString() ?? 'https://pycshop-staging.krepiec15.workers.dev';
  const body = buildRobotsTxt({
    isProduction: import.meta.env.MODE === 'production',
    siteUrl,
  });

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
};
