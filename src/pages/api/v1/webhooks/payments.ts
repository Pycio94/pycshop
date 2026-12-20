import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { FakePaymentProvider } from '../../../../lib/adapters/payments/fake';
import { processPaymentWebhookEvent } from '../../../../lib/domain/orders';
import { ApiError, jsonOk } from '../../../../lib/http/error-format';
import { withApiHandler } from '../../../../lib/http/handler';
import { parseServerEnv, resolveEmailConfig } from '../../../../lib/security/env';

export const prerender = false;

function readEnv() {
  const raw = env as unknown as Record<string, unknown>;
  return parseServerEnv({
    ENVIRONMENT: env.ENVIRONMENT,
    SENTRY_DSN: raw.SENTRY_DSN,
    SESSION_HMAC_SECRET: raw.SESSION_HMAC_SECRET,
    EMAIL_FROM: raw.EMAIL_FROM,
    OWNER_ALERT_EMAIL: raw.OWNER_ALERT_EMAIL,
    SITE_URL: raw.SITE_URL,
  });
}

const handleWebhook = withApiHandler(
  '/api/v1/webhooks/payments',
  async ({ request }) => {
    const serverEnv = readEnv();
    if (serverEnv.ENVIRONMENT === 'production') {
      throw new ApiError('INTERNAL', 'Webhook płatności nie jest jeszcze aktywny.', 503);
    }

    const emailCfg = resolveEmailConfig(serverEnv);
    const provider = new FakePaymentProvider(serverEnv.ENVIRONMENT);

    let event;
    try {
      event = await provider.parseWebhook(request);
    } catch {
      throw new ApiError('VALIDATION_FAILED', 'Nieprawidłowy payload webhooka.', 400);
    }

    const result = await processPaymentWebhookEvent(env.DB, {
      provider: 'fake',
      event,
      siteUrl: emailCfg.siteUrl,
      ownerAlertEmail: emailCfg.ownerAlertEmail,
    });

    return jsonOk({ ok: true, ...result });
  },
  { getEnv: readEnv },
);

export const POST: APIRoute = async ({ request }) => handleWebhook(request);
