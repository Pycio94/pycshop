import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { enqueueEmail } from '../../../lib/domain/email-outbox';
import { generateUlid } from '../../../lib/domain/inventory';
import { sendSecondaryOwnerAlert } from '../../../lib/http/alerts';
import { ApiError, jsonOk } from '../../../lib/http/error-format';
import { withApiHandler } from '../../../lib/http/handler';
import { assertSameOrigin, readJsonBodyLimited } from '../../../lib/http/session';
import { applyAdminHeaders, authenticateAdminRequest } from '../../../lib/security/admin-auth';
import { verifyAdminCsrfToken } from '../../../lib/security/admin-csrf';
import { parseServerEnv, resolveEmailConfig } from '../../../lib/security/env';

export const prerender = false;

const TestAlertSchema = z
  .object({
    csrfToken: z.string().trim().min(1).max(200),
  })
  .strict();

function rawEnv() {
  return env as unknown as Record<string, unknown>;
}

const handlePost = withApiHandler('/api/admin/test-alert', async ({ request }) => {
  assertSameOrigin(request);
  const raw = rawEnv();
  const admin = await authenticateAdminRequest(request, raw);
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  const isForm = contentType.includes('application/x-www-form-urlencoded');

  let body: unknown;
  if (isForm) {
    const form = new URLSearchParams(await request.text());
    body = { csrfToken: form.get('csrfToken') ?? '' };
  } else {
    body = await readJsonBodyLimited(request, 2048);
  }

  const parsed = TestAlertSchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError('VALIDATION_FAILED', 'Nieprawidłowy token CSRF.', 400);
  }

  const csrfValid = await verifyAdminCsrfToken(
    admin.csrfSecret,
    admin.email,
    parsed.data.csrfToken,
  );
  if (!csrfValid) {
    throw new ApiError('UNAUTHORIZED', 'Token CSRF wygasł lub jest nieprawidłowy.', 403);
  }

  const serverEnv = parseServerEnv({
    ENVIRONMENT: env.ENVIRONMENT,
    SENTRY_DSN: raw.SENTRY_DSN,
    SESSION_HMAC_SECRET: raw.SESSION_HMAC_SECRET,
    RESEND_API_KEY: raw.RESEND_API_KEY,
    EMAIL_FROM: raw.EMAIL_FROM,
    SUPPORT_EMAIL: raw.SUPPORT_EMAIL,
    OWNER_ALERT_EMAIL: raw.OWNER_ALERT_EMAIL,
    OWNER_ALERT_WEBHOOK_URL: raw.OWNER_ALERT_WEBHOOK_URL,
    SITE_URL: raw.SITE_URL,
  });
  const emailCfg = resolveEmailConfig(serverEnv);
  const nowMs = Date.now();

  const secondary = await sendSecondaryOwnerAlert({
    title: 'Testowy alert operacyjny (M16)',
    message: 'Weryfikacja kanału powiadomień właściciela wywołana ręcznie z panelu /admin.',
    details: { triggeredBy: admin.email },
    environment: serverEnv.ENVIRONMENT,
    sentryDsn: serverEnv.SENTRY_DSN,
    webhookUrl: emailCfg.ownerAlertWebhookUrl,
  });

  let emailQueued = false;
  if (emailCfg.ownerAlertEmail) {
    const minuteBucket = Math.floor(nowMs / 60_000);
    const queued = await enqueueEmail(env.DB, {
      kind: 'owner_alert',
      toEmail: emailCfg.ownerAlertEmail,
      payload: {
        title: 'Testowy alert operacyjny (M16)',
        message: 'Weryfikacja kolejki e-mail właściciela z panelu /admin.',
        details: { environment: serverEnv.ENVIRONMENT },
      },
      dedupeKey: `admin_test_alert:${minuteBucket}`,
      nowMs,
    });
    emailQueued = queued.enqueued;
  }

  await env.DB.prepare(
    `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
     VALUES (?, ?, ?, 'admin.test_alert', 'system', 'alerts', NULL, ?)`,
  )
    .bind(
      generateUlid(nowMs),
      nowMs,
      admin.email,
      JSON.stringify({
        sentrySent: secondary.sentrySent,
        webhookSent: secondary.webhookSent,
        emailQueued,
      }),
    )
    .run();

  if (isForm) {
    const headers = new Headers({ Location: '/admin?ok=test_alert_sent' });
    applyAdminHeaders(headers);
    return new Response(null, { status: 303, headers });
  }

  const res = jsonOk({
    ok: true,
    sentrySent: secondary.sentrySent,
    webhookSent: secondary.webhookSent,
    emailQueued,
  });
  applyAdminHeaders(res.headers);
  return res;
});

export const POST: APIRoute = async ({ request }) => handlePost(request);
