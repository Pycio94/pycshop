import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import {
  closeDropEarly,
  toggleDropSalesEnabled,
  triggerSiteRebuild,
} from '../../../lib/domain/admin';
import { ApiError, jsonOk } from '../../../lib/http/error-format';
import { withApiHandler } from '../../../lib/http/handler';
import { assertSameOrigin, readJsonBodyLimited } from '../../../lib/http/session';
import { applyAdminHeaders, authenticateAdminRequest } from '../../../lib/security/admin-auth';
import { verifyAdminCsrfToken } from '../../../lib/security/admin-csrf';

export const prerender = false;

const DropActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('toggle_sales'),
      dropId: z.string().trim().min(1).max(160),
      salesEnabled: z.boolean(),
      csrfToken: z.string().trim().min(1).max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal('close_early'),
      dropId: z.string().trim().min(1).max(160),
      reason: z.string().trim().min(1).max(300),
      confirm: z.literal(true),
      csrfToken: z.string().trim().min(1).max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal('trigger_rebuild'),
      confirm: z.literal(true),
      csrfToken: z.string().trim().min(1).max(200),
    })
    .strict(),
]);

function rawEnv() {
  return env as unknown as Record<string, unknown>;
}

function redirectWith(path: string, kind: 'ok' | 'err', msg: string): Response {
  const headers = new Headers({
    Location: `${path}?${kind}=${encodeURIComponent(msg)}`,
  });
  applyAdminHeaders(headers);
  return new Response(null, { status: 303, headers });
}

const handlePost = withApiHandler('/api/admin/drop', async ({ request }) => {
  assertSameOrigin(request);
  const admin = await authenticateAdminRequest(request, rawEnv());
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  const isForm = contentType.includes('application/x-www-form-urlencoded');

  let input: unknown;
  if (isForm) {
    const form = new URLSearchParams(await request.text());
    const action = form.get('action') ?? '';
    if (action === 'toggle_sales') {
      input = {
        action,
        dropId: form.get('dropId') ?? '',
        salesEnabled: form.get('salesEnabled') === 'true',
        csrfToken: form.get('csrfToken') ?? '',
      };
    } else if (action === 'close_early') {
      input = {
        action,
        dropId: form.get('dropId') ?? '',
        reason: form.get('reason') ?? '',
        confirm: form.get('confirm') === 'on',
        csrfToken: form.get('csrfToken') ?? '',
      };
    } else {
      input = {
        action,
        confirm: form.get('confirm') === 'on',
        csrfToken: form.get('csrfToken') ?? '',
      };
    }
  } else {
    input = await readJsonBodyLimited(request, 8192);
  }

  const parsed = DropActionSchema.safeParse(input);
  if (!parsed.success) {
    if (isForm) {
      return redirectWith(
        '/admin/stock',
        'err',
        'Nieprawidłowe dane operacji lub brak potwierdzenia.',
      );
    }
    throw new ApiError('VALIDATION_FAILED', 'Nieprawidłowe dane operacji.', 400);
  }

  const csrfOk = await verifyAdminCsrfToken(admin.csrfSecret, admin.email, parsed.data.csrfToken);
  if (!csrfOk) {
    throw new ApiError('UNAUTHORIZED', 'Nieprawidłowy token CSRF.', 403);
  }

  try {
    if (parsed.data.action === 'toggle_sales') {
      const res = await toggleDropSalesEnabled(env.DB, {
        dropId: parsed.data.dropId,
        salesEnabled: parsed.data.salesEnabled,
        actor: admin.email,
      });
      if (isForm) return redirectWith('/admin/stock', 'ok', 'salesToggled');
      return jsonOk({ ok: true, ...res });
    }

    if (parsed.data.action === 'close_early') {
      const res = await closeDropEarly(env.DB, {
        dropId: parsed.data.dropId,
        reason: parsed.data.reason,
        actor: admin.email,
      });
      if (isForm) return redirectWith('/admin/stock', 'ok', 'dropClosed');
      return jsonOk({ ok: true, ...res });
    }

    const res = await triggerSiteRebuild(env.DB, {
      githubDispatchToken: admin.githubDispatchToken,
      githubRepo: admin.githubRepo,
      actor: admin.email,
    });
    if (isForm) return redirectWith('/admin/stock', 'ok', 'rebuildTriggered');
    return jsonOk({ ok: true, ...res });
  } catch (error) {
    if (isForm && error instanceof ApiError) {
      return redirectWith('/admin/stock', 'err', error.message);
    }
    throw error;
  }
});

export const POST: APIRoute = async ({ request }) => handlePost(request);
