import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { listAdminOrders } from '../../../lib/domain/admin';
import { jsonOk } from '../../../lib/http/error-format';
import { withApiHandler } from '../../../lib/http/handler';
import { applyAdminHeaders, authenticateAdminRequest } from '../../../lib/security/admin-auth';

export const prerender = false;

const handleGet = withApiHandler('/api/admin/orders', async ({ request }) => {
  await authenticateAdminRequest(request, env as unknown as Record<string, unknown>);
  const status = new URL(request.url).searchParams.get('status') ?? undefined;
  const orders = await listAdminOrders(env.DB, { status });
  const headers = new Headers();
  applyAdminHeaders(headers);
  return jsonOk({ ok: true, orders }, { headers: Object.fromEntries(headers.entries()) });
});

export const GET: APIRoute = async ({ request }) => handleGet(request);
