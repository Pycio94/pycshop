import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { adjustVariantStock } from '../../../lib/domain/inventory';
import { ApiError, jsonOk } from '../../../lib/http/error-format';
import { withApiHandler } from '../../../lib/http/handler';
import { assertSameOrigin, readJsonBodyLimited } from '../../../lib/http/session';
import { applyAdminHeaders, authenticateAdminRequest } from '../../../lib/security/admin-auth';
import { verifyAdminCsrfToken } from '../../../lib/security/admin-csrf';

export const prerender = false;

const StockAdjustSchema = z
  .object({
    variantId: z.string().trim().min(1).max(160),
    delta: z
      .number()
      .int()
      .refine((v) => v !== 0, 'Zmiana nie może być zerowa.'),
    reason: z.string().trim().min(1).max(300),
    csrfToken: z.string().trim().min(1).max(200),
  })
  .strict();

function rawEnv() {
  return env as unknown as Record<string, unknown>;
}

const handlePost = withApiHandler('/api/admin/stock', async ({ request }) => {
  assertSameOrigin(request);
  const admin = await authenticateAdminRequest(request, rawEnv());
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  const isForm = contentType.includes('application/x-www-form-urlencoded');

  let input: unknown;
  if (isForm) {
    const form = new URLSearchParams(await request.text());
    input = {
      variantId: form.get('variantId') ?? '',
      delta: Number(form.get('delta')),
      reason: form.get('reason') ?? '',
      csrfToken: form.get('csrfToken') ?? '',
    };
  } else {
    input = await readJsonBodyLimited(request, 8192);
  }

  const parsed = StockAdjustSchema.safeParse(input);
  if (!parsed.success) {
    if (isForm) {
      return redirectWith('/admin/stock', 'err', 'Nieprawidłowe dane korekty.');
    }
    throw new ApiError('VALIDATION_FAILED', 'Nieprawidłowe dane korekty.', 400);
  }

  const csrfOk = await verifyAdminCsrfToken(admin.csrfSecret, admin.email, parsed.data.csrfToken);
  if (!csrfOk) {
    throw new ApiError('UNAUTHORIZED', 'Nieprawidłowy token CSRF.', 403);
  }

  try {
    const result = await adjustVariantStock(env.DB, {
      variantId: parsed.data.variantId,
      delta: parsed.data.delta,
      reason: parsed.data.reason,
      actor: admin.email,
    });
    if (isForm) {
      return redirectWith('/admin/stock', 'ok', 'stockUpdated');
    }
    const headers = new Headers();
    applyAdminHeaders(headers);
    return jsonOk({ ok: true, ...result }, { headers: Object.fromEntries(headers.entries()) });
  } catch (error) {
    if (isForm && error instanceof ApiError) {
      return redirectWith('/admin/stock', 'err', error.message);
    }
    throw error;
  }
});

function redirectWith(path: string, kind: 'ok' | 'err', msg: string): Response {
  const headers = new Headers({
    Location: `${path}?${kind}=${encodeURIComponent(msg)}`,
  });
  applyAdminHeaders(headers);
  return new Response(null, { status: 303, headers });
}

export const POST: APIRoute = async ({ request }) => handlePost(request);
