let serverClockOffsetMs = 0;

/**
 * Updates the client-to-server clock offset (`serverNow - midpointClientNow`).
 */
export function updateServerClock(
  serverNowMs: number,
  requestStartedMs = Date.now(),
  responseReceivedMs = requestStartedMs,
): number {
  const clientMidpointMs = Math.round((requestStartedMs + responseReceivedMs) / 2);
  serverClockOffsetMs = serverNowMs - clientMidpointMs;
  return serverClockOffsetMs;
}

export function getClockOffsetMs(): number {
  return serverClockOffsetMs;
}

export function getServerNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}

export function resetServerClock(): void {
  serverClockOffsetMs = 0;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMs: number;
}

/**
 * Splits remaining milliseconds into non-negative calendar countdown units.
 */
export function formatCountdownParts(remainingMs: number): CountdownParts {
  const totalMs = Math.max(0, Math.floor(remainingMs));
  const totalSeconds = Math.floor(totalMs / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return { days, hours, minutes, seconds, totalMs };
}
