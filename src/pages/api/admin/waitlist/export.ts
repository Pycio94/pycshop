import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { exportWaitlistCsv } from '../../../../lib/domain/admin';
import { withApiHandler } from '../../../../lib/http/handler';
import { applyAdminHeaders, authenticateAdminRequest } from '../../../../lib/security/admin-auth';

export const prerender = false;

const handleGet = withApiHandler('/api/admin/waitlist/export', async ({ request }) => {
  const admin = await authenticateAdminRequest(request, env as unknown as Record<string, unknown>);
  const csv = await exportWaitlistCsv(env.DB, { actor: admin.email });
  const headers = new Headers({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="waitlist.csv"',
  });
  applyAdminHeaders(headers);
  return new Response(csv, { status: 200, headers });
});

export const GET: APIRoute = async ({ request }) => handleGet(request);
