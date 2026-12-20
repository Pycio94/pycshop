export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'expired'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refund_required'
  | 'refunded';

/**
 * Allowed SQL-guarded order state transitions (SPEC.md §3.5).
 */
export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending_payment: ['paid', 'expired', 'cancelled', 'refund_required'],
  expired: ['paid', 'refund_required'],
  paid: ['packed', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  cancelled: ['refunded'],
  refund_required: ['refunded'],
  delivered: [],
  refunded: [],
};

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return ALLOWED_ORDER_TRANSITIONS[from].includes(to);
}

/**
 * Masks an email address for public buyer status pages (e.g. `jan.kowalski@example.pl` -> `j***@example.pl`).
 */
export function maskEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  return `${local[0]}***@${domain}`;
}

/**
 * Masks a phone number, exposing only the last 3 digits.
 */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 3) return '***';
  return `*** *** ${digits.slice(-3)}`;
}

/**
 * Masks a buyer's full name (e.g. `Jan Kowalski` -> `Jan K.`).
 */
export function maskFullName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '***';
  if (parts.length === 1) return `${parts[0][0]}***`;
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

/**
 * Produces a privacy-safe shipping destination summary (locker code or courier city only).
 */
export function maskShippingSummary(shippingMethod: string, shippingDataJson: string): string {
  try {
    const parsed = JSON.parse(shippingDataJson) as {
      lockerCode?: string;
      city?: string;
      postalCode?: string;
    };
    if (shippingMethod === 'inpost_locker' && parsed.lockerCode) {
      return `InPost Paczkomat ${parsed.lockerCode}`;
    }
    if (shippingMethod === 'courier' && parsed.city) {
      return `Kurier — ${parsed.city}`;
    }
  } catch {
    // Fallback below
  }
  return shippingMethod === 'inpost_locker' ? 'InPost Paczkomat' : 'Kurier';
}
