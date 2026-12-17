import { checkHealth } from '../lib/http/health';

export interface ScheduledResult {
  ok: boolean;
  cron: string;
  scheduledTime: number;
  durationMs: number;
}

/**
 * Shared cron handler invoked every minute by Cloudflare Cron Triggers.
 * M0 spike verifies D1 access and execution path; M7-M11 add hold expiry, outbox, and reconcile jobs.
 */
export async function runScheduled(
  controller: Pick<ScheduledController, 'cron' | 'scheduledTime'>,
  env: Cloudflare.Env,
): Promise<ScheduledResult> {
  const health = await checkHealth(env.DB, env.ENVIRONMENT ?? 'local');
  const result: ScheduledResult = {
    ok: health.ok,
    cron: controller.cron,
    scheduledTime: controller.scheduledTime,
    durationMs: health.durationMs,
  };

  console.info(JSON.stringify({ event: 'cron.tick', ...result }));
  return result;
}
