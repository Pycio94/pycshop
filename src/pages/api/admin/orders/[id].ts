import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { createPaymentProvider } from '../../../../lib/adapters/payments';
import {
  cancelOrderByAdmin,
  markOrderDelivered,
  markOrderPacked,
  markOrderRefunded,
  markOrderShipped,
} from '../../../../lib/domain/orders';
import { ApiError, jsonOk } from '../../../../lib/http/error-format';
import { withApiHandler } from '../../../../lib/http/handler';
import { assertSameOrigin, readJsonBodyLimited } from '../../../../lib/http/session';
import { applyAdminHeaders, authenticateAdminRequest } from '../../../../lib/security/admin-auth';
import { verifyAdminCsrfToken } from '../../../../lib/security/admin-csrf';
import { resolveEmailConfig } from '../../../../lib/security/env';

export const prerender = false;

const ActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('pack'),
      csrfToken: z.string().trim().min(1).max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal('ship'),
      trackingNumber: z.string().trim().min(4).max(80),
      csrfToken: z.string().trim().min(1).max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal('deliver'),
      csrfToken: z.string().trim().min(1).max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal('cancel'),
      restock: z.boolean(),
      reason: z.string().trim().min(1).max(300),
      confirm: z.literal(true),
      csrfToken: z.string().trim().min(1).max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal('refund'),
      confirm: z.literal(true),
      csrfToken: z.string().trim().min(1).max(200),
    })
    .strict(),
]);

function redirectWith(orderId: string, kind: 'ok' | 'err', msg: string): Response {
  const headers = new Headers({
    Location: `/admin/orders/${orderId}?${kind}=${encodeURIComponent(msg)}`,
  });
  applyAdminHeaders(headers);
  return new Response(null, { status: 303, headers });
}

const handlePost = withApiHandler('/api/admin/orders/[id]', async ({ request }) => {
  assertSameOrigin(request);
  const admin = await authenticateAdminRequest(request, env as unknown as Record<string, unknown>);
  const orderId = new URL(request.url).pathname.split('/').pop() ?? '';
  if (!orderId) {
    throw new ApiError('NOT_FOUND', 'Nie znaleziono zamówienia.', 404);
  }

  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  const isForm = contentType.includes('application/x-www-form-urlencoded');

  let input: unknown;
  if (isForm) {
    const form = new URLSearchParams(await request.text());
    const action = form.get('action') ?? '';
    if (action === 'ship') {
      input = {
        action,
        trackingNumber: form.get('trackingNumber') ?? '',
        csrfToken: form.get('csrfToken') ?? '',
      };
    } else if (action === 'cancel') {
      input = {
        action,
        restock: form.get('restock') === 'on',
        reason: form.get('reason') ?? '',
        confirm: form.get('confirm') === 'on',
        csrfToken: form.get('csrfToken') ?? '',
      };
    } else if (action === 'refund') {
      input = {
        action,
        confirm: form.get('confirm') === 'on',
        csrfToken: form.get('csrfToken') ?? '',
      };
    } else {
      input = {
        action,
        csrfToken: form.get('csrfToken') ?? '',
      };
    }
  } else {
    input = await readJsonBodyLimited(request, 8192);
  }

  const parsed = ActionSchema.safeParse(input);
  if (!parsed.success) {
    if (isForm)
      return redirectWith(orderId, 'err', 'Nieprawidłowe dane operacji lub brak potwierdzenia.');
    throw new ApiError('VALIDATION_FAILED', 'Nieprawidłowe dane operacji.', 400);
  }

  const csrfOk = await verifyAdminCsrfToken(admin.csrfSecret, admin.email, parsed.data.csrfToken);
  if (!csrfOk) {
    throw new ApiError('UNAUTHORIZED', 'Nieprawidłowy token CSRF.', 403);
  }

  const emailCfg = resolveEmailConfig(admin.serverEnv);
  try {
    let result: { status: string };
    if (parsed.data.action === 'pack') {
      result = await markOrderPacked(env.DB, { orderId, actor: admin.email });
    } else if (parsed.data.action === 'ship') {
      result = await markOrderShipped(env.DB, {
        orderId,
        trackingNumber: parsed.data.trackingNumber,
        siteUrl: emailCfg.siteUrl,
        actor: admin.email,
      });
    } else if (parsed.data.action === 'deliver') {
      result = await markOrderDelivered(env.DB, { orderId, actor: admin.email });
    } else if (parsed.data.action === 'cancel') {
      result = await cancelOrderByAdmin(env.DB, {
        orderId,
        restock: parsed.data.restock,
        reason: parsed.data.reason,
        siteUrl: emailCfg.siteUrl,
        actor: admin.email,
      });
    } else {
      const { provider } = createPaymentProvider(admin.serverEnv);
      result = await markOrderRefunded(env.DB, {
        orderId,
        siteUrl: emailCfg.siteUrl,
        actor: admin.email,
        paymentProvider: provider,
      });
    }

    if (isForm) return redirectWith(orderId, 'ok', `status_${result.status}`);
    return jsonOk({ ok: true, ...result });
  } catch (error) {
    if (isForm && error instanceof ApiError) {
      return redirectWith(orderId, 'err', error.message);
    }
    throw error;
  }
});

export const POST: APIRoute = async ({ request }) => handlePost(request);
