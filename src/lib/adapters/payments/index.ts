import { resolvePaymentConfig, type ServerEnv } from '../../security/env';
import { FakePaymentProvider } from './fake';
import { StripePaymentProvider } from './stripe';
import type { PaymentProvider } from './types';

export interface ResolvedPaymentAdapter {
  provider: PaymentProvider;
  providerName: 'stripe' | 'fake';
  mode: 'live' | 'test';
}

/**
 * Selects the configured payment provider adapter (fails closed in `production` without live Stripe keys).
 */
export function createPaymentProvider(
  serverEnv: ServerEnv,
  fetchImpl?: typeof fetch,
): ResolvedPaymentAdapter {
  const cfg = resolvePaymentConfig(serverEnv);
  if (cfg.provider === 'stripe') {
    return {
      provider: new StripePaymentProvider({
        secretKey: cfg.secretKey,
        webhookSecret: cfg.webhookSecret,
        mode: cfg.mode,
        fetchImpl,
      }),
      providerName: 'stripe',
      mode: cfg.mode,
    };
  }

  return {
    provider: new FakePaymentProvider(serverEnv.ENVIRONMENT),
    providerName: 'fake',
    mode: 'test',
  };
}
