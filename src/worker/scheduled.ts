import { checkHealth } from '../lib/http/health';
import { logError, logInfo } from '../lib/http/logger';
import { captureServerException } from '../lib/http/sentry';

export interface ScheduledResult {
  ok: boolean;
  cron: string;
  scheduledTime: number;
  durationMs: number;
}

/**
 * Shared cron handler invoked every minute by Cloudflare Cron Triggers.
 * M5 adds structured logging and Sentry capture; M7-M11 add hold expiry, outbox, and reconcile jobs.
 */
export async function runScheduled(
  controller: Pick<ScheduledController, 'cron' | 'scheduledTime'>,
  env: Cloudflare.Env,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<ScheduledResult> {
  const environment = env.ENVIRONMENT ?? 'local';
  const sentryDsn = (env as unknown as Record<string, string | undefined>).SENTRY_DSN;

  try {
    const health = await checkHealth(env.DB, environment);
    const result: ScheduledResult = {
      ok: health.ok,
      cron: controller.cron,
      scheduledTime: controller.scheduledTime,
      durationMs: health.durationMs,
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
