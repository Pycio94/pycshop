import { ApiError, jsonError } from './error-format';
import { logError, logInfo } from './logger';
import { captureServerException } from './sentry';

export interface HandlerContext {
  requestId: string;
  request: Request;
  environment: string;
  sentryDsn?: string;
  waitUntil?: (promise: Promise<unknown>) => void;
}

/**
 * Wraps JSON API routes with requestId tracing, structured logs, error normalization, and Sentry reporting.
 */
export function withApiHandler(
  route: string,
  handler: (ctx: HandlerContext) => Promise<Response>,
  options: {
    getEnv?: () => { ENVIRONMENT?: string; SENTRY_DSN?: string };
    fetchImpl?: typeof fetch;
  } = {},
) {
  return async (
    request: Request,
    waitUntil?: (promise: Promise<unknown>) => void,
  ): Promise<Response> => {
    const startedAt = Date.now();
    const requestId = crypto.randomUUID();
    const runtimeEnv = options.getEnv?.() ?? {};
    const environment = runtimeEnv.ENVIRONMENT ?? 'local';
    const sentryDsn = runtimeEnv.SENTRY_DSN;

    try {
      const response = await handler({
        requestId,
        request,
        environment,
        sentryDsn,
        waitUntil,
      });

      const ms = Math.max(0, Date.now() - startedAt);
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', headers.get('Cache-Control') ?? 'no-store');
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('X-Request-Id', requestId);

      logInfo({
        event: 'http.request',
        requestId,
        route,
        status: response.status,
        ms,
      });

      return new Response(response.body, {
        status: response.status,
        headers,
      });
    } catch (error) {
      const ms = Math.max(0, Date.now() - startedAt);

      if (error instanceof ApiError) {
        logInfo({
          event: 'http.api_error',
          requestId,
          route,
          status: error.status,
          code: error.code,
          ms,
        });
        return jsonError(error.code, error.message, error.status, error.details, {
          'X-Request-Id': requestId,
        });
      }

      logError({
        event: 'http.unhandled_error',
        requestId,
        route,
        status: 500,
        ms,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        errorMessage: error instanceof Error ? error.message : String(error),
      });

      await captureServerException(error, {
        dsn: sentryDsn,
        context: { environment, requestId, route },
        fetchImpl: options.fetchImpl,
        waitUntil,
      });

      return jsonError('INTERNAL', 'Wystąpił wewnętrzny błąd serwera.', 500, undefined, {
        'X-Request-Id': requestId,
      });
    }
  };
}
