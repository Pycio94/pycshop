import type {
  CreatePaymentInput,
  CreatePaymentResult,
  NormalizedPaymentEvent,
  PaymentProvider,
  PaymentStatusResult,
  RefundResult,
} from './types';

export const STRIPE_API_BASE = 'https://api.stripe.com/v1';
export const STRIPE_CHECKOUT_ORIGIN = 'https://checkout.stripe.com/';
export const STRIPE_SIGNATURE_TOLERANCE_SEC = 300;
/** 31 minutes — safely above Stripe Checkout's 30-minute minimum `expires_at`. */
export const STRIPE_CHECKOUT_MIN_TTL_SEC = 1860;
const MAX_WEBHOOK_BYTES = 65_536;

export interface StripeProviderOptions {
  secretKey: string;
  webhookSecret: string;
  mode: 'live' | 'test';
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const normA = a.toLowerCase();
  const normB = b.toLowerCase();
  if (normA.length !== normB.length || normA.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < normA.length; i++) {
    diff |= normA.charCodeAt(i) ^ normB.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifies a Stripe webhook `Stripe-Signature` header using pure Web Crypto HMAC-SHA-256.
 * Enforces timestamp tolerance (default 300s) and checks all `v1` signatures for rotation safety.
 */
export async function verifyStripeSignature(params: {
  rawBody: string;
  signatureHeader: string | null;
  webhookSecret: string;
  nowSec?: number;
  toleranceSec?: number;
}): Promise<boolean> {
  if (!params.signatureHeader || !params.webhookSecret) return false;

  const parts = params.signatureHeader.split(',').map((part) => part.trim());
  let timestampStr: string | null = null;
  const v1Signatures: string[] = [];

  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();
    if (key === 't' && /^\d+$/.test(value)) {
      timestampStr = value;
    } else if (key === 'v1' && value.length > 0) {
      v1Signatures.push(value);
    }
  }

  if (!timestampStr || v1Signatures.length === 0) return false;

  const timestampSec = Number(timestampStr);
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const toleranceSec = params.toleranceSec ?? STRIPE_SIGNATURE_TOLERANCE_SEC;
  if (!Number.isSafeInteger(timestampSec) || Math.abs(nowSec - timestampSec) > toleranceSec) {
    return false;
  }

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(params.webhookSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signedPayload = `${timestampStr}.${params.rawBody}`;
  const macBuffer = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(signedPayload));
  const expectedHex = bytesToHex(new Uint8Array(macBuffer));

  return v1Signatures.some((candidate) => timingSafeEqualHex(expectedHex, candidate));
}

interface StripeSessionResponse {
  id?: string;
  url?: string;
  status?: string;
  payment_status?: string;
  amount_total?: number;
  payment_intent?: string | { id?: string } | null;
  metadata?: Record<string, string>;
}

interface StripeRefundResponse {
  id?: string;
  amount?: number;
  status?: string;
}

interface StripeWebhookPayload {
  id?: string;
  type?: string;
  data?: {
    object?: {
      id?: string;
      payment_status?: string;
      amount_total?: number;
      amount_refunded?: number;
      payment_intent?: string | { id?: string } | null;
      metadata?: Record<string, string>;
    };
  };
}

function extractPaymentIntentId(
  value: string | { id?: string } | null | undefined,
): string | undefined {
  if (typeof value === 'string' && value.length > 0) return value;
  if (value && typeof value === 'object' && typeof value.id === 'string' && value.id.length > 0) {
    return value.id;
  }
  return undefined;
}

async function readStripeErrorSummary(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: { code?: string; param?: string; message?: string };
    };
    const parts = [
      body.error?.code ? `code=${body.error.code}` : '',
      body.error?.param ? `param=${body.error.param}` : '',
      body.error?.message ? body.error.message : '',
    ].filter(Boolean);
    return parts.join(' ').slice(0, 200);
  } catch {
    return '';
  }
}

/**
 * Zero-dependency Stripe Poland Hosted Checkout adapter (`fetch` + Web Crypto, `workerd`-safe).
 * Supports `card` (incl. Apple Pay / Google Pay), `blik`, and `p24` in `PLN` (`locale=pl`).
 */
export class StripePaymentProvider implements PaymentProvider {
  readonly mode: 'live' | 'test';
  private readonly secretKey: string;
  private readonly webhookSecret: string;
  private readonly fetchImpl: typeof fetch;
  private readonly nowMs: () => number;

  constructor(options: StripeProviderOptions) {
    this.secretKey = options.secretKey;
    this.webhookSecret = options.webhookSecret;
    this.mode = options.mode;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
    this.nowMs = options.nowMs ?? Date.now;
  }

  private authHeaders(extra?: Record<string, string>): Headers {
    const headers = new Headers({
      Authorization: `Bearer ${this.secretKey}`,
      ...extra,
    });
    return headers;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new Error('amountMinor must be a positive integer.');
    }
    if (input.currency !== 'PLN') {
      throw new Error('Only PLN currency is supported.');
    }

    const nowSec = Math.floor(this.nowMs() / 1000);
    const minExpiresAt = nowSec + STRIPE_CHECKOUT_MIN_TTL_SEC;
    const expiresAt = Math.max(minExpiresAt, input.expiresAtSec ?? minExpiresAt);

    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('currency', 'pln');
    form.set('locale', 'pl');
    form.set('customer_email', input.customerEmail);
    form.set('client_reference_id', input.orderId ?? input.reservationId);
    // Omit payment_method_types to use Stripe Dynamic Payment Methods (card, Apple/Google Pay, blik, p24 from Dashboard).
    form.set('expires_at', String(expiresAt));

    if (input.successUrl) form.set('success_url', input.successUrl);
    if (input.cancelUrl) form.set('cancel_url', input.cancelUrl);

    form.set('metadata[reservation_id]', input.reservationId);
    if (input.orderId) {
      form.set('metadata[order_id]', input.orderId);
      form.set('payment_intent_data[metadata][order_id]', input.orderId);
    }
    if (input.publicNumber) {
      form.set('metadata[public_number]', input.publicNumber);
      form.set('payment_intent_data[metadata][public_number]', input.publicNumber);
    }

    const items =
      input.lineItems && input.lineItems.length > 0
        ? input.lineItems
        : [{ name: input.description, unitAmountMinor: input.amountMinor, qty: 1 }];

    items.forEach((item, index) => {
      form.set(`line_items[${index}][price_data][currency]`, 'pln');
      form.set(`line_items[${index}][price_data][unit_amount]`, String(item.unitAmountMinor));
      form.set(`line_items[${index}][price_data][product_data][name]`, item.name.slice(0, 200));
      form.set(`line_items[${index}][quantity]`, String(item.qty));
    });

    const idempotencyKey =
      input.idempotencyKey ?? `checkout_${input.orderId ?? input.reservationId}_${nowSec}`;

    const fetchFn = this.fetchImpl;
    const response = await fetchFn(`${STRIPE_API_BASE}/checkout/sessions`, {
      method: 'POST',
      headers: this.authHeaders({
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': idempotencyKey,
      }),
      body: form.toString(),
    });

    if (!response.ok) {
      const detail = await readStripeErrorSummary(response);
      throw new Error(
        detail
          ? `Stripe create session failed (${response.status}): ${detail}`
          : `Stripe create session failed (${response.status}).`,
      );
    }

    const data = (await response.json()) as StripeSessionResponse;
    if (!data.id || !data.url || !data.url.startsWith(STRIPE_CHECKOUT_ORIGIN)) {
      throw new Error('Stripe returned an invalid checkout session response.');
    }

    return {
      provider: 'stripe',
      providerRef: data.id,
      status: 'pending',
      redirectUrl: data.url,
      mode: this.mode,
    };
  }

  async parseWebhook(request: Request): Promise<NormalizedPaymentEvent | null> {
    const contentLength = Number(request.headers.get('content-length') ?? 0);
    if (contentLength > MAX_WEBHOOK_BYTES) {
      throw new Error('Stripe webhook payload exceeds maximum size.');
    }

    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BYTES) {
      throw new Error('Stripe webhook payload exceeds maximum size.');
    }

    const valid = await verifyStripeSignature({
      rawBody,
      signatureHeader: request.headers.get('stripe-signature'),
      webhookSecret: this.webhookSecret,
      nowSec: Math.floor(this.nowMs() / 1000),
      toleranceSec: STRIPE_SIGNATURE_TOLERANCE_SEC,
    });

    if (!valid) {
      throw new Error('Invalid Stripe webhook signature.');
    }

    const payload = JSON.parse(rawBody) as StripeWebhookPayload;
    const obj = payload.data?.object;
    if (!payload.id || !payload.type || !obj?.id) {
      throw new Error('Invalid Stripe webhook payload structure.');
    }

    const orderId = obj.metadata?.order_id;
    const paymentIntentId = extractPaymentIntentId(obj.payment_intent);

    switch (payload.type) {
      case 'checkout.session.completed': {
        // For async methods (e.g. Przelewy24), payment_status is 'unpaid' until bank confirmation.
        if (obj.payment_status !== 'paid') return null;
        return {
          eventId: payload.id,
          type: 'payment.succeeded',
          providerRef: obj.id,
          amountMinor: obj.amount_total,
          currency: 'PLN',
          orderId,
          paymentIntentId,
          raw: payload,
        };
      }
      case 'checkout.session.async_payment_succeeded':
        return {
          eventId: payload.id,
          type: 'payment.succeeded',
          providerRef: obj.id,
          amountMinor: obj.amount_total,
          currency: 'PLN',
          orderId,
          paymentIntentId,
          raw: payload,
        };
      case 'checkout.session.async_payment_failed':
        return {
          eventId: payload.id,
          type: 'payment.failed',
          providerRef: obj.id,
          orderId,
          paymentIntentId,
          raw: payload,
        };
      case 'checkout.session.expired':
        return {
          eventId: payload.id,
          type: 'payment.expired',
          providerRef: obj.id,
          orderId,
          paymentIntentId,
          raw: payload,
        };
      case 'charge.refunded':
        return {
          eventId: payload.id,
          type: 'payment.refunded',
          providerRef: paymentIntentId ?? obj.id,
          amountMinor: obj.amount_refunded,
          currency: 'PLN',
          orderId,
          paymentIntentId,
          raw: payload,
        };
      default:
        return null;
    }
  }

  async getPaymentStatus(ref: string): Promise<PaymentStatusResult> {
    const fetchFn = this.fetchImpl;
    const response = await fetchFn(
      `${STRIPE_API_BASE}/checkout/sessions/${encodeURIComponent(ref)}`,
      {
        method: 'GET',
        headers: this.authHeaders(),
      },
    );

    if (!response.ok) {
      const detail = await readStripeErrorSummary(response);
      throw new Error(
        detail
          ? `Stripe get session failed (${response.status}): ${detail}`
          : `Stripe get session failed (${response.status}).`,
      );
    }

    const data = (await response.json()) as StripeSessionResponse;
    let status: PaymentStatusResult['status'] = 'pending';
    if (data.payment_status === 'paid') {
      status = 'succeeded';
    } else if (data.status === 'expired') {
      status = 'expired';
    }

    return {
      providerRef: data.id ?? ref,
      status,
      amountMinor: data.amount_total,
      paymentIntentId: extractPaymentIntentId(data.payment_intent),
    };
  }

  async refund(ref: string, amountMinor: number): Promise<RefundResult> {
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      throw new Error('amountMinor must be a positive integer.');
    }

    let paymentIntentId: string | undefined;
    if (ref.startsWith('cs_')) {
      const session = await this.getPaymentStatus(ref);
      paymentIntentId = session.paymentIntentId;
    } else if (ref.startsWith('pi_')) {
      paymentIntentId = ref;
    }

    if (!paymentIntentId) {
      throw new Error(`Cannot resolve Stripe PaymentIntent for ref: ${ref}`);
    }

    const form = new URLSearchParams();
    form.set('payment_intent', paymentIntentId);
    form.set('amount', String(amountMinor));

    const fetchFn = this.fetchImpl;
    const response = await fetchFn(`${STRIPE_API_BASE}/refunds`, {
      method: 'POST',
      headers: this.authHeaders({
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': `refund_${ref}_${amountMinor}`,
      }),
      body: form.toString(),
    });

    if (!response.ok) {
      const detail = await readStripeErrorSummary(response);
      throw new Error(
        detail
          ? `Stripe refund failed (${response.status}): ${detail}`
          : `Stripe refund failed (${response.status}).`,
      );
    }

    const data = (await response.json()) as StripeRefundResponse;
    if (!data.id) {
      throw new Error('Stripe returned an invalid refund response.');
    }

    return {
      providerRef: ref,
      refundRef: data.id,
      amountMinor: data.amount ?? amountMinor,
      status: data.status === 'succeeded' ? 'refunded' : 'pending',
    };
  }
}
