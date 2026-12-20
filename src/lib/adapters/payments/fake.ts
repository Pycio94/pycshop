import type {
  CreatePaymentInput,
  CreatePaymentResult,
  NormalizedPaymentEvent,
  PaymentProvider,
  PaymentStatusResult,
  RefundResult,
} from './types';

/**
 * Deterministic test payment provider for M8–M11 (SPEC.md §4.1).
 * Fails closed in `production`.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly environment: string;

  constructor(environment: string) {
    if (environment === 'production') {
      throw new Error('FakePaymentProvider is disabled in production.');
    }
    this.environment = environment;
  }

  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    if (input.amountMinor <= 0 || !Number.isInteger(input.amountMinor)) {
      return Promise.reject(new Error('amountMinor must be a positive integer.'));
    }

    return Promise.resolve({
      provider: 'fake',
      providerRef: `fake_pay_${input.reservationId}`,
      status: 'test_authorized',
      redirectUrl: null,
      mode: 'test',
    });
  }

  async parseWebhook(request: Request): Promise<NormalizedPaymentEvent> {
    const body = (await request.json()) as {
      eventId?: string;
      type?: NormalizedPaymentEvent['type'];
      providerRef?: string;
      amountMinor?: number;
    };

    if (!body.eventId || !body.type || !body.providerRef) {
      throw new Error('Invalid fake webhook payload.');
    }

    return {
      eventId: body.eventId,
      type: body.type,
      providerRef: body.providerRef,
      amountMinor: body.amountMinor,
      currency: 'PLN',
      raw: body,
    };
  }

  getPaymentStatus(ref: string): Promise<PaymentStatusResult> {
    return Promise.resolve({
      providerRef: ref,
      status: 'succeeded',
    });
  }

  refund(ref: string, amountMinor: number): Promise<RefundResult> {
    if (amountMinor <= 0 || !Number.isInteger(amountMinor)) {
      return Promise.reject(new Error('amountMinor must be a positive integer.'));
    }

    return Promise.resolve({
      providerRef: ref,
      refundRef: `fake_ref_${ref}`,
      amountMinor,
      status: 'refunded',
    });
  }
}
