import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { createPaymentProvider } from '../../../../lib/adapters/payments';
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
    STRIPE_SECRET_KEY: raw.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: raw.STRIPE_WEBHOOK_SECRET,
  });
}

const handleWebhook = withApiHandler(
  '/api/v1/webhooks/payments',
  async ({ request }) => {
    const serverEnv = readEnv();
    const emailCfg = resolveEmailConfig(serverEnv);
    const { provider, providerName } = createPaymentProvider(serverEnv);

    let event;
    try {
      event = await provider.parseWebhook(request);
    } catch {
      throw new ApiError('VALIDATION_FAILED', 'Nieprawidłowy podpis lub payload webhooka.', 400);
    }

    if (!event) {
      return jsonOk({ ok: true, outcome: 'ignored' });
    }

    const result = await processPaymentWebhookEvent(env.DB, {
      provider: providerName,
      event,
      paymentProvider: providerName === 'stripe' ? provider : undefined,
      siteUrl: emailCfg.siteUrl,
      ownerAlertEmail: emailCfg.ownerAlertEmail,
    });

    return jsonOk({ ok: true, ...result });
  },
  { getEnv: readEnv },
);

export const POST: APIRoute = async ({ request }) => handleWebhook(request);
