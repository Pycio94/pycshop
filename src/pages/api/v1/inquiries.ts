import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { pl } from '../../../i18n/pl';
import {
  enforceInquiryRateLimit,
  type WorkersRateLimitBinding,
} from '../../../lib/adapters/rate-limit';
import { verifyTurnstileToken } from '../../../lib/adapters/turnstile';
import { DirectInquiryInputSchema, submitDirectOrderInquiry } from '../../../lib/domain/inquiries';
import { ApiError, jsonOk } from '../../../lib/http/error-format';
import { withApiHandler } from '../../../lib/http/handler';
import { assertSameOrigin, getClientIp, readJsonBodyLimited } from '../../../lib/http/session';
import {
  parseServerEnv,
  resolveEmailConfig,
  resolveReservationSecrets,
} from '../../../lib/security/env';
import { hashIpDaily } from '../../../lib/security/hmac';

export const prerender = false;

function readEnv() {
  const raw = env as unknown as Record<string, unknown>;
  return parseServerEnv({
    ENVIRONMENT: env.ENVIRONMENT,
    SENTRY_DSN: raw.SENTRY_DSN,
    SESSION_HMAC_SECRET: raw.SESSION_HMAC_SECRET,
    IP_HMAC_SECRET: raw.IP_HMAC_SECRET,
    TURNSTILE_SECRET_KEY: raw.TURNSTILE_SECRET_KEY,
    RESEND_API_KEY: raw.RESEND_API_KEY,
    EMAIL_FROM: raw.EMAIL_FROM,
    SUPPORT_EMAIL: raw.SUPPORT_EMAIL,
    OWNER_ALERT_EMAIL: raw.OWNER_ALERT_EMAIL,
    OWNER_ALERT_WEBHOOK_URL: raw.OWNER_ALERT_WEBHOOK_URL,
    SITE_URL: raw.SITE_URL,
  });
}

const handlePostInquiry = withApiHandler(
  '/api/v1/inquiries',
  async ({ request }) => {
    assertSameOrigin(request);

    const serverEnv = readEnv();
    const secrets = resolveReservationSecrets(serverEnv);
    const emailCfg = resolveEmailConfig(serverEnv);
    const ownerEmail = emailCfg.ownerAlertEmail ?? emailCfg.supportEmail;
    if (!ownerEmail) {
      throw new ApiError('INTERNAL', 'Brak skonfigurowanego adresu odbiorcy zapytań.', 500);
    }

    const body = await readJsonBodyLimited(request, 8192);
    const parsed = DirectInquiryInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError('VALIDATION_FAILED', 'Sprawdź poprawność pól formularza.', 400, {
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    const ip = getClientIp(request);
    const ipHash = await hashIpDaily(secrets.ipHmacSecret, ip);
    const rawBindings = env as unknown as Record<string, WorkersRateLimitBinding | undefined>;
    await enforceInquiryRateLimit({
      ipHash,
      ipBinding: rawBindings.RL_INQUIRY_IP,
    });

    const turnstile = await verifyTurnstileToken({
      secretKey: secrets.turnstileSecretKey,
      token: parsed.data.turnstileToken,
      remoteIp: ip,
      environment: serverEnv.ENVIRONMENT,
    });
    if (!turnstile.ok) {
      throw new ApiError('BOT_CHECK_FAILED', pl.directContact.botCheckFailed, 403, {
        errorCodes: turnstile.errorCodes,
      });
    }

    await submitDirectOrderInquiry(env.DB, {
      input: parsed.data,
      ownerEmail,
    });

    return jsonOk({
      ok: true,
      message: pl.directContact.successBody,
    });
  },
  { getEnv: readEnv },
);

export const POST: APIRoute = async ({ request }) => handlePostInquiry(request);
