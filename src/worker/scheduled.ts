import { releaseExpiredHolds } from '../lib/domain/inventory';
import { checkHealth } from '../lib/http/health';
import { logError, logInfo, logWarn } from '../lib/http/logger';
import { captureServerException } from '../lib/http/sentry';

export interface ScheduledResult {
  ok: boolean;
  cron: string;
  scheduledTime: number;
  durationMs: number;
  expiredHolds: number;
}

/**
 * Shared cron handler invoked every minute by Cloudflare Cron Triggers.
 * M7 sweeps expired reservation holds; M9-M11 add email outbox, drop alerts, and reconcile jobs.
 */
export async function runScheduled(
  controller: Pick<ScheduledController, 'cron' | 'scheduledTime'>,
  env: Cloudflare.Env,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<ScheduledResult> {
  const environment = env.ENVIRONMENT ?? 'local';
  const sentryDsn = (env as unknown as Record<string, string | undefined>).SENTRY_DSN;
  const nowMs = controller.scheduledTime || Date.now();

  try {
    const health = await checkHealth(env.DB, environment);
    let expiredHolds = 0;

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

    const result: ScheduledResult = {
      ok: health.ok,
      cron: controller.cron,
      scheduledTime: controller.scheduledTime,
      durationMs: health.durationMs,
      expiredHolds,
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
