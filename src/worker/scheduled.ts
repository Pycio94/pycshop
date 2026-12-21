import { LocalEmailProvider } from '../lib/adapters/email/local';
import { ResendEmailProvider } from '../lib/adapters/email/resend';
import {
  enqueueEmail,
  processEmailOutbox,
  type ProcessOutboxResult,
} from '../lib/domain/email-outbox';
import { checkInventoryInvariants, releaseExpiredHolds } from '../lib/domain/inventory';
import { runDataRetentionCleanup, type DataRetentionResult } from '../lib/domain/legal';
import { evaluateFreeTierUsage, evaluateHoldExpiryRate } from '../lib/domain/ops-alerts';
import { cleanupStalePendingSubscribers, enqueueScheduledDropAlerts } from '../lib/domain/waitlist';
import { sendSecondaryOwnerAlert } from '../lib/http/alerts';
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
  retention?: DataRetentionResult;
  holdExpiryAlert?: boolean;
  usageAlert?: boolean;
  reconcileOk?: boolean;
  reconcileViolations?: string[];
}

/**
 * Shared cron handler invoked every minute by Cloudflare Cron Triggers.
 * M7 sweeps expired holds; M9 queues drop alerts, processes email outbox, and cleans stale pending signups daily;
 * M11 runs daily 03:00 UTC inventory invariant reconciliation (`I1`–`I4`).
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
    let retention: DataRetentionResult | undefined;
    let holdExpiryAlert: boolean | undefined;
    let usageAlert: boolean | undefined;
    let reconcileOk: boolean | undefined;
    let reconcileViolations: string[] | undefined;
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

      const utc = new Date(nowMs);
      if (utc.getUTCMinutes() % 15 === 0) {
        const expiryReport = await evaluateHoldExpiryRate(env.DB, nowMs);
        holdExpiryAlert = expiryReport.triggered;
        if (expiryReport.triggered) {
          const pct = Math.round(expiryReport.ratio * 100);
          const hourBucket = utc.toISOString().slice(0, 13);
          await sendSecondaryOwnerAlert({
            title: 'High hold-expiry rate',
            message: `Wygasło ${expiryReport.expired}/${expiryReport.total} rezerwacji (${pct}%) w ostatniej godzinie.`,
            details: { ...expiryReport, hourBucket },
            environment,
            sentryDsn: serverEnv.SENTRY_DSN,
            webhookUrl: emailCfg.ownerAlertWebhookUrl,
            waitUntil,
          });
          if (emailCfg.ownerAlertEmail) {
            await enqueueEmail(env.DB, {
              kind: 'owner_alert',
              toEmail: emailCfg.ownerAlertEmail,
              payload: {
                title: `Wysoki odsetek wygasłych rezerwacji (${pct}%)`,
                message: `W ciągu ostatniej godziny wygasło ${expiryReport.expired} z ${expiryReport.total} rezerwacji.`,
                details: { ...expiryReport },
              },
              dedupeKey: `hold_expiry_spike:${hourBucket}`,
              nowMs,
            });
          }
        }
      }

      if (utc.getUTCHours() === 3 && utc.getUTCMinutes() === 0) {
        const cleaned = await cleanupStalePendingSubscribers(env.DB, nowMs);
        pendingCleaned = cleaned.deletedCount;
        retention = await runDataRetentionCleanup(env.DB, nowMs);

        if (utc.getUTCDay() === 1) {
          const usage = await evaluateFreeTierUsage(env.DB, nowMs);
          usageAlert = usage.triggered;
          if (usage.triggered) {
            const utcDate = utc.toISOString().slice(0, 10);
            await sendSecondaryOwnerAlert({
              title: 'Free-tier quota warning (>= 70%)',
              message: usage.warnings.join(' '),
              details: {
                dailySent: usage.dailySent,
                monthlySent: usage.monthlySent,
                confirmedWaitlist: usage.confirmedWaitlist,
                date: utcDate,
              },
              environment,
              sentryDsn: serverEnv.SENTRY_DSN,
              webhookUrl: emailCfg.ownerAlertWebhookUrl,
              waitUntil,
            });
            if (emailCfg.ownerAlertEmail) {
              await enqueueEmail(env.DB, {
                kind: 'owner_alert',
                toEmail: emailCfg.ownerAlertEmail,
                payload: {
                  title: 'Ostrzeżenie o limitach darmowych planów (>= 70%)',
                  message: usage.warnings.join(' '),
                  details: {
                    dailySent: usage.dailySent,
                    monthlySent: usage.monthlySent,
                    confirmedWaitlist: usage.confirmedWaitlist,
                  },
                },
                dedupeKey: `free_tier_usage:${utcDate}`,
                nowMs,
              });
            }
          }
        }

        const report = await checkInventoryInvariants(env.DB);
        reconcileOk = report.ok;
        reconcileViolations = report.violations;

        if (!report.ok) {
          const utcDate = utc.toISOString().slice(0, 10);
          await sendSecondaryOwnerAlert({
            title: 'Inventory reconcile mismatch',
            message: `Wykryto ${report.violations.length} niezgodności inwariantów I1–I4.`,
            details: { violations: report.violations, date: utcDate },
            environment,
            sentryDsn: serverEnv.SENTRY_DSN,
            webhookUrl: emailCfg.ownerAlertWebhookUrl,
            waitUntil,
          });
          if (emailCfg.ownerAlertEmail) {
            await enqueueEmail(env.DB, {
              kind: 'owner_alert',
              toEmail: emailCfg.ownerAlertEmail,
              payload: {
                title: 'Niezgodność stanów magazynowych (reconcile)',
                message: `Nocna weryfikacja wykryła ${report.violations.length} błędów I1–I4.`,
                details: { violations: report.violations },
              },
              dedupeKey: `reconcile_mismatch:${utcDate}`,
              nowMs,
            });
          }
        }
      }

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
      ...(retention !== undefined ? { retention } : {}),
      ...(holdExpiryAlert !== undefined ? { holdExpiryAlert } : {}),
      ...(usageAlert !== undefined ? { usageAlert } : {}),
      ...(reconcileOk !== undefined ? { reconcileOk, reconcileViolations } : {}),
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
