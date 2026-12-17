import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { checkHealth } from '../../src/lib/http/health';
import { runScheduled } from '../../src/worker/scheduled';

describe('M0 Workers runtime spike: D1 and scheduled handler', () => {
  it('queries D1 via env.DB in workerd', async () => {
    const result = await checkHealth(env.DB, env.ENVIRONMENT);
    expect(result.ok).toBe(true);
    expect(result.db).toBe('ok');
    expect(result.environment).toBe('local');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('executes scheduled cron handler against D1', async () => {
    const scheduled = await runScheduled(
      { cron: '* * * * *', scheduledTime: Date.now() },
      env as unknown as Cloudflare.Env,
    );
    expect(scheduled.ok).toBe(true);
    expect(scheduled.cron).toBe('* * * * *');
  });
});
