export interface HealthCheckResult {
  ok: boolean;
  db: 'ok' | 'error';
  environment: string;
  durationMs: number;
}

/**
 * Executes a trivial D1 query to verify Worker-to-D1 connectivity and measure latency.
 */
export async function checkHealth(db: D1Database, environment: string): Promise<HealthCheckResult> {
  const startedAt = Date.now();
  try {
    const row = await db.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    const durationMs = Math.max(0, Date.now() - startedAt);
    const ok = row?.ok === 1;
    return {
      ok,
      db: ok ? 'ok' : 'error',
      environment,
      durationMs,
    };
  } catch {
    return {
      ok: false,
      db: 'error',
      environment,
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  }
}
