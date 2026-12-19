export const TEST_TURNSTILE_PASS_SECRET = '1x00000000000000000000AA';
export const TEST_TURNSTILE_FAIL_SECRET = '2x00000000000000000000AB';

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export interface TurnstileVerificationResult {
  ok: boolean;
  errorCodes: string[];
}

/**
 * Verifies a Cloudflare Turnstile token via `siteverify` (or official test keys outside production).
 */
export async function verifyTurnstileToken(input: {
  secretKey: string;
  token: string | undefined;
  remoteIp?: string;
  environment?: string;
  fetchImpl?: typeof fetch;
}): Promise<TurnstileVerificationResult> {
  const token = input.token?.trim() ?? '';
  if (token.length === 0) {
    return { ok: false, errorCodes: ['missing-input-response'] };
  }

  // Deterministic offline handling for official Cloudflare test keys outside production.
  if (input.environment !== 'production' && !input.fetchImpl) {
    if (input.secretKey === TEST_TURNSTILE_PASS_SECRET) {
      return { ok: true, errorCodes: [] };
    }
    if (input.secretKey === TEST_TURNSTILE_FAIL_SECRET) {
      return { ok: false, errorCodes: ['invalid-input-response'] };
    }
  }

  const form = new URLSearchParams();
  form.set('secret', input.secretKey);
  form.set('response', token);
  if (input.remoteIp) {
    form.set('remoteip', input.remoteIp);
  }

  const fetchFn = input.fetchImpl ?? fetch;
  try {
    const response = await fetchFn(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!response.ok) {
      return { ok: false, errorCodes: [`http-${response.status}`] };
    }
    const payload = (await response.json()) as {
      success?: boolean;
      'error-codes'?: string[];
    };
    return {
      ok: payload.success === true,
      errorCodes: payload['error-codes'] ?? [],
    };
  } catch {
    return { ok: false, errorCodes: ['siteverify-network-error'] };
  }
}
