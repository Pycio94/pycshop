export type PaymentEventType =
  'payment.succeeded' | 'payment.failed' | 'payment.expired' | 'payment.refunded';

export interface CreatePaymentInput {
  reservationId: string;
  orderId?: string;
  amountMinor: number;
  currency: 'PLN';
  customerEmail: string;
  customerName: string;
  description: string;
}

export interface CreatePaymentResult {
  provider: string;
  providerRef: string;
  status: 'pending' | 'test_authorized';
  redirectUrl: string | null;
  mode: 'live' | 'test';
}

export interface NormalizedPaymentEvent {
  eventId: string;
  type: PaymentEventType;
  providerRef: string;
  amountMinor?: number;
  currency?: 'PLN';
  raw?: unknown;
}

export interface PaymentStatusResult {
  providerRef: string;
  status: 'pending' | 'succeeded' | 'failed' | 'expired' | 'refunded';
  amountMinor?: number;
}

export interface RefundResult {
  providerRef: string;
  refundRef: string;
  amountMinor: number;
  status: 'refunded' | 'pending';
}

/**
 * Payment gateway abstraction (SPEC.md §4.1).
 * Real provider is selected in Gate G1 / Milestone M12.
 */
export interface PaymentProvider {
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  parseWebhook(request: Request): Promise<NormalizedPaymentEvent>;
  getPaymentStatus(ref: string): Promise<PaymentStatusResult>;
  refund(ref: string, amountMinor: number): Promise<RefundResult>;
}
