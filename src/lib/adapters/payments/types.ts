export type PaymentEventType =
  'payment.succeeded' | 'payment.failed' | 'payment.expired' | 'payment.refunded';

export interface PaymentLineItem {
  name: string;
  unitAmountMinor: number;
  qty: number;
}

export interface CreatePaymentInput {
  reservationId: string;
  orderId?: string;
  publicNumber?: string;
  amountMinor: number;
  currency: 'PLN';
  customerEmail: string;
  customerName: string;
  description: string;
  lineItems?: PaymentLineItem[];
  successUrl?: string;
  cancelUrl?: string;
  expiresAtSec?: number;
  idempotencyKey?: string;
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
  orderId?: string;
  paymentIntentId?: string;
  raw?: unknown;
}

export interface PaymentStatusResult {
  providerRef: string;
  status: 'pending' | 'succeeded' | 'failed' | 'expired' | 'refunded';
  amountMinor?: number;
  paymentIntentId?: string;
}

export interface RefundResult {
  providerRef: string;
  refundRef: string;
  amountMinor: number;
  status: 'refunded' | 'pending';
}

/**
 * Payment gateway abstraction (SPEC.md §4.1).
 * Uses Stripe Poland Hosted Checkout in production (`src/lib/adapters/payments/stripe.ts`).
 */
export interface PaymentProvider {
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  parseWebhook(request: Request): Promise<NormalizedPaymentEvent | null>;
  getPaymentStatus(ref: string): Promise<PaymentStatusResult>;
  refund(ref: string, amountMinor: number): Promise<RefundResult>;
}
