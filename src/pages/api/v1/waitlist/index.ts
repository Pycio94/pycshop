import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import {
  enforceWaitlistRateLimit,
  type WorkersRateLimitBinding,
} from '../../../../lib/adapters/rate-limit';
import { verifyTurnstileToken } from '../../../../lib/adapters/turnstile';
import { subscribeWaitlist } from '../../../../lib/domain/waitlist';
import { ApiError, jsonOk } from '../../../../lib/http/error-format';
import { withApiHandler } from '../../../../lib/http/handler';
import { assertSameOrigin, getClientIp, readJsonBodyLimited } from '../../../../lib/http/session';
import {
  parseServerEnv,
  resolveEmailConfig,
  resolveReservationSecrets,
} from '../../../../lib/security/env';
import { hashIpDaily } from '../../../../lib/security/hmac';

export const prerender = false;

const WaitlistSubscribeSchema = z
  .object({
    email: z.string().trim().max(160).pipe(z.email('Podaj poprawny adres e-mail.')),
    turnstileToken: z.string().trim().min(1).max(4096).optional(),
    source: z.string().trim().max(64).optional(),
  })
  .strict();

const UNIFORM_SUCCESS_MESSAGE =
  'Jeśli ten adres może zostać zapisany, wysłaliśmy wiadomość z prośbą o potwierdzenie.';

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

const handlePostWaitlist = withApiHandler(
  '/api/v1/waitlist',
  async ({ request }) => {
    assertSameOrigin(request);

    const serverEnv = readEnv();
    const secrets = resolveReservationSecrets(serverEnv);
    const emailCfg = resolveEmailConfig(serverEnv);

    const body = await readJsonBodyLimited(request, 8192);
    const parsed = WaitlistSubscribeSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError('VALIDATION_FAILED', 'Sprawdź wpisany adres e-mail.', 400, {
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    const ip = getClientIp(request);
    const ipHash = await hashIpDaily(secrets.ipHmacSecret, ip);
    const rawBindings = env as unknown as Record<string, WorkersRateLimitBinding | undefined>;
    await enforceWaitlistRateLimit({
      ipHash,
      ipBinding: rawBindings.RL_WAITLIST_IP,
    });

    const turnstile = await verifyTurnstileToken({
      secretKey: secrets.turnstileSecretKey,
      token: parsed.data.turnstileToken,
      remoteIp: ip,
      environment: serverEnv.ENVIRONMENT,
    });
    if (!turnstile.ok) {
      throw new ApiError(
        'BOT_CHECK_FAILED',
        'Weryfikacja antybotowa nie powiodła się. Spróbuj ponownie.',
        403,
        { errorCodes: turnstile.errorCodes },
      );
    }

    await subscribeWaitlist(env.DB, {
      email: parsed.data.email,
      source: parsed.data.source,
      siteUrl: emailCfg.siteUrl,
      unsubscribeSecret: emailCfg.unsubscribeSecret,
    });

    return jsonOk({
      ok: true,
      message: UNIFORM_SUCCESS_MESSAGE,
    });
  },
  { getEnv: readEnv },
);

export const POST: APIRoute = async ({ request }) => handlePostWaitlist(request);
