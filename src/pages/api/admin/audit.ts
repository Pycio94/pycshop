import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { listAuditLog } from '../../../lib/domain/admin';
import { jsonOk } from '../../../lib/http/error-format';
import { withApiHandler } from '../../../lib/http/handler';
import { applyAdminHeaders, authenticateAdminRequest } from '../../../lib/security/admin-auth';

export const prerender = false;

const handleGet = withApiHandler('/api/admin/audit', async ({ request }) => {
  await authenticateAdminRequest(request, env as unknown as Record<string, unknown>);
  const rows = await listAuditLog(env.DB);
  const headers = new Headers();
  applyAdminHeaders(headers);
  return jsonOk({ ok: true, rows }, { headers: Object.fromEntries(headers.entries()) });
});

export const GET: APIRoute = async ({ request }) => handleGet(request);
