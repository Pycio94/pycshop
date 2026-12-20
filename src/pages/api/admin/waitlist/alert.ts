import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { triggerDropAlertNow } from '../../../../lib/domain/admin';
import { ApiError, jsonOk } from '../../../../lib/http/error-format';
import { withApiHandler } from '../../../../lib/http/handler';
import { assertSameOrigin, readJsonBodyLimited } from '../../../../lib/http/session';
import { applyAdminHeaders, authenticateAdminRequest } from '../../../../lib/security/admin-auth';
import { verifyAdminCsrfToken } from '../../../../lib/security/admin-csrf';
import { resolveEmailConfig } from '../../../../lib/security/env';

export const prerender = false;

const AlertSchema = z
  .object({
    dropId: z.string().trim().min(1).max(160),
    confirm: z.literal(true),
    csrfToken: z.string().trim().min(1).max(200),
  })
  .strict();

function redirectWith(path: string, kind: 'ok' | 'err', msg: string): Response {
  const headers = new Headers({
    Location: `${path}?${kind}=${encodeURIComponent(msg)}`,
  });
  applyAdminHeaders(headers);
  return new Response(null, { status: 303, headers });
}

const handlePost = withApiHandler('/api/admin/waitlist/alert', async ({ request }) => {
  assertSameOrigin(request);
  const admin = await authenticateAdminRequest(request, env as unknown as Record<string, unknown>);
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  const isForm = contentType.includes('application/x-www-form-urlencoded');

  let input: unknown;
  if (isForm) {
    const form = new URLSearchParams(await request.text());
    input = {
      dropId: form.get('dropId') ?? '',
      confirm: form.get('confirm') === 'on',
      csrfToken: form.get('csrfToken') ?? '',
    };
  } else {
    input = await readJsonBodyLimited(request, 8192);
  }

  const parsed = AlertSchema.safeParse(input);
  if (!parsed.success) {
    if (isForm) {
      return redirectWith(
        '/admin/waitlist',
        'err',
        'Potwierdź wysłanie alertu przed uruchomieniem.',
      );
    }
    throw new ApiError('VALIDATION_FAILED', 'Wymagane jest potwierdzenie wysłania alertu.', 400);
  }

  const csrfOk = await verifyAdminCsrfToken(admin.csrfSecret, admin.email, parsed.data.csrfToken);
  if (!csrfOk) {
    throw new ApiError('UNAUTHORIZED', 'Nieprawidłowy token CSRF.', 403);
  }

  const emailCfg = resolveEmailConfig(admin.serverEnv);
  try {
    const result = await triggerDropAlertNow(env.DB, {
      dropId: parsed.data.dropId,
      siteUrl: emailCfg.siteUrl,
      unsubscribeSecret: emailCfg.unsubscribeSecret,
      actor: admin.email,
    });
    if (isForm) {
      return redirectWith('/admin/waitlist', 'ok', 'alertQueued');
    }
    return jsonOk({ ok: true, ...result });
  } catch (error) {
    if (isForm && error instanceof ApiError) {
      return redirectWith('/admin/waitlist', 'err', error.message);
    }
    throw error;
  }
});

export const POST: APIRoute = async ({ request }) => handlePost(request);
