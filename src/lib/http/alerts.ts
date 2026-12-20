import { logError, scrubSensitiveData } from './logger';
import { captureServerException } from './sentry';

export interface SecondaryAlertInput {
  title: string;
  message: string;
  details?: Record<string, unknown>;
  environment: string;
  sentryDsn?: string;
  webhookUrl?: string;
  fetchImpl?: typeof fetch;
  waitUntil?: (promise: Promise<unknown>) => void;
}

export interface SecondaryAlertResult {
  sentrySent: boolean;
  webhookSent: boolean;
}

/**
 * Secondary non-email owner alert channel (SPEC.md §4.3 / §6.4).
 * Used when email delivery dead-letters so alerts do not depend solely on email.
 * Never throws on alert transport failure.
 */
export async function sendSecondaryOwnerAlert(
  input: SecondaryAlertInput,
): Promise<SecondaryAlertResult> {
  const scrubbedDetails = scrubSensitiveData(input.details ?? {}) as Record<string, unknown>;
  logError({
    event: 'owner.secondary_alert',
    title: input.title,
    message: input.message,
    ...scrubbedDetails,
  });

  const sentryOutcome = await captureServerException(
    new Error(`[${input.title}] ${input.message}`),
    {
      dsn: input.sentryDsn,
      context: {
        environment: input.environment,
        route: 'owner.secondary_alert',
        extra: scrubbedDetails,
      },
      fetchImpl: input.fetchImpl,
      waitUntil: input.waitUntil,
    },
  );

  let webhookSent = false;
  if (input.webhookUrl) {
    const fetchFn = input.fetchImpl ?? fetch;
    const payload = JSON.stringify({
      source: 'pycshop',
      environment: input.environment,
      title: input.title,
      message: input.message,
      details: scrubbedDetails,
      at: new Date().toISOString(),
    });

    const postPromise = fetchFn(input.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    })
      .then((res) => res.ok)
      .catch(() => false);

    if (input.waitUntil) {
      input.waitUntil(postPromise);
      webhookSent = true;
    } else {
      webhookSent = await postPromise;
    }
  }

  return {
    sentrySent: sentryOutcome.sent,
    webhookSent,
  };
}
