import { LocalEmailProvider } from '../lib/adapters/email/local';
import { ResendEmailProvider } from '../lib/adapters/email/resend';
import { processEmailOutbox, type ProcessOutboxResult } from '../lib/domain/email-outbox';
import { releaseExpiredHolds } from '../lib/domain/inventory';
import { cleanupStalePendingSubscribers, enqueueScheduledDropAlerts } from '../lib/domain/waitlist';
import { checkHealth } from '../lib/http/health';
import { logError, logInfo, logWarn } from '../lib/http/logger';
import { captureServerException } from '../lib/http/sentry';
import { parseServerEnv, resolveEmailConfig } from '../lib/security/env';

export interface ScheduledResult {
  ok: boolean;
  cron: string;
  scheduledTime: number;
  durationMs: number;
  expiredHolds: number;
  alertsQueued: number;
  outbox: ProcessOutboxResult;
  pendingCleaned: number;
}

/**
 * Shared cron handler invoked every minute by Cloudflare Cron Triggers.
 * M7 sweeps expired reservation holds; M9 queues drop alerts, processes email outbox, and cleans stale pending signups daily.
 */
export async function runScheduled(
  controller: Pick<ScheduledController, 'cron' | 'scheduledTime'>,
  env: Cloudflare.Env,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<ScheduledResult> {
  const rawEnv = env as unknown as Record<string, unknown>;
  const environment = env.ENVIRONMENT ?? 'local';
  const sentryDsn = rawEnv.SENTRY_DSN as string | undefined;
  const nowMs = controller.scheduledTime || Date.now();

  try {
    const health = await checkHealth(env.DB, environment);
    let expiredHolds = 0;
    let alertsQueued = 0;
    let pendingCleaned = 0;
    let outbox: ProcessOutboxResult = { claimed: 0, sent: 0, retried: 0, deadLettered: 0 };

    try {
      const swept = await releaseExpiredHolds(env.DB, nowMs);
      expiredHolds = swept.expiredCount;
    } catch (sweepError) {
      const msg = sweepError instanceof Error ? sweepError.message : String(sweepError);
      if (msg.includes('no such table')) {
        logWarn({ event: 'cron.sweep_skipped_unmigrated', reason: msg });
      } else {
        throw sweepError;
      }
    }

    try {
      const serverEnv = parseServerEnv({
        ENVIRONMENT: environment,
        SENTRY_DSN: rawEnv.SENTRY_DSN,
        SESSION_HMAC_SECRET: rawEnv.SESSION_HMAC_SECRET,
        RESEND_API_KEY: rawEnv.RESEND_API_KEY,
        EMAIL_FROM: rawEnv.EMAIL_FROM,
        SUPPORT_EMAIL: rawEnv.SUPPORT_EMAIL,
        OWNER_ALERT_EMAIL: rawEnv.OWNER_ALERT_EMAIL,
        OWNER_ALERT_WEBHOOK_URL: rawEnv.OWNER_ALERT_WEBHOOK_URL,
        SITE_URL: rawEnv.SITE_URL,
      });
      const emailCfg = resolveEmailConfig(serverEnv);

      const alertResult = await enqueueScheduledDropAlerts(env.DB, {
        siteUrl: emailCfg.siteUrl,
        unsubscribeSecret: emailCfg.unsubscribeSecret,
        nowMs,
      });
      alertsQueued = alertResult.alertsQueued;

      if (emailCfg.resendApiKey || environment !== 'production') {
        const provider = emailCfg.resendApiKey
          ? new ResendEmailProvider({ apiKey: emailCfg.resendApiKey })
          : new LocalEmailProvider();

        outbox = await processEmailOutbox(env.DB, {
          provider,
          from: emailCfg.emailFrom,
          replyTo: emailCfg.supportEmail,
          environment,
          sentryDsn: serverEnv.SENTRY_DSN,
          ownerAlertWebhookUrl: emailCfg.ownerAlertWebhookUrl,
          waitUntil,
          nowMs,
        });
      }

      const utc = new Date(nowMs);
      if (utc.getUTCHours() === 3 && utc.getUTCMinutes() === 0) {
        const cleaned = await cleanupStalePendingSubscribers(env.DB, nowMs);
        pendingCleaned = cleaned.deletedCount;
      }
    } catch (emailError) {
      const msg = emailError instanceof Error ? emailError.message : String(emailError);
      if (msg.includes('no such table') || msg.includes('no such column')) {
        logWarn({ event: 'cron.email_skipped_unmigrated', reason: msg });
      } else {
        throw emailError;
      }
    }

    const result: ScheduledResult = {
      ok: health.ok,
      cron: controller.cron,
      scheduledTime: controller.scheduledTime,
      durationMs: health.durationMs,
      expiredHolds,
      alertsQueued,
      outbox,
      pendingCleaned,
    };

    logInfo({ event: 'cron.tick', ...result });
    return result;
  } catch (error) {
    logError({
      event: 'cron.error',
      cron: controller.cron,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    await captureServerException(error, {
      dsn: sentryDsn,
      context: { environment, route: 'cron.scheduled' },
      waitUntil,
    });
    throw error;
  }
}
