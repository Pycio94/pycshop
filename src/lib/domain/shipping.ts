export type ParcelSize = 'A' | 'B' | 'C';
export type ShippingMethod = 'inpost_locker' | 'courier';

export interface ShippingOption {
  method: ShippingMethod;
  parcelSize: ParcelSize;
  priceMinor: number;
  currency: 'PLN';
}

const PARCEL_RANK: Record<ParcelSize, number> = {
  A: 1,
  B: 2,
  C: 3,
};

/**
 * Baseline flat shipping rates in integer grosz (PLN), pending Gate G2.
 */
const SHIPPING_RATE_TABLE: Record<ShippingMethod, Record<ParcelSize, number>> = {
  inpost_locker: {
    A: 1699,
    B: 1899,
    C: 2099,
  },
  courier: {
    A: 1999,
    B: 2299,
    C: 2599,
  },
};

export const SHIPPING_METHODS: readonly ShippingMethod[] = ['inpost_locker', 'courier'];

/**
 * Resolves the largest parcel size required for a single-parcel order (`C > B > A`, default `'A'`).
 */
export function resolveMaxParcelSize(sizes: readonly ParcelSize[]): ParcelSize {
  let max: ParcelSize = 'A';
  for (const size of sizes) {
    if (PARCEL_RANK[size] > PARCEL_RANK[max]) {
      max = size;
    }
  }
  return max;
}

/**
 * Computes authoritative server-side shipping price for a given method and max parcel size.
 */
export function getShippingOption(
  method: ShippingMethod,
  maxParcelSize: ParcelSize,
): ShippingOption {
  return {
    method,
    parcelSize: maxParcelSize,
    priceMinor: SHIPPING_RATE_TABLE[method][maxParcelSize],
    currency: 'PLN',
  };
}

/**
 * Returns all available server-computed shipping options for a given max parcel size.
 */
export function getShippingOptions(maxParcelSize: ParcelSize): ShippingOption[] {
  return SHIPPING_METHODS.map((method) => getShippingOption(method, maxParcelSize));
}
