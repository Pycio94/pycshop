export type ParcelSize = 'XS' | 'A' | 'B' | 'C';
export type ShippingMethod = 'inpost_locker' | 'courier';

export const FREE_LOCKER_SHIPPING_THRESHOLD_MINOR = 20_000;
export const MINI_PARCEL_MAX_WEIGHT_G = 3000;

export interface ParcelSpec {
  size: ParcelSize;
  label: string;
  dimensionsLabel: string;
  maxWeightG: number;
}

export const PARCEL_SPECS: Record<ParcelSize, ParcelSpec> = {
  XS: {
    size: 'XS',
    label: 'XS (Mini)',
    dimensionsLabel: 'maks. 4×23×40 cm, do 3 kg',
    maxWeightG: MINI_PARCEL_MAX_WEIGHT_G,
  },
  A: {
    size: 'A',
    label: 'A',
    dimensionsLabel: 'maks. 8×38×64 cm, do 25 kg',
    maxWeightG: 25_000,
  },
  B: {
    size: 'B',
    label: 'B',
    dimensionsLabel: 'maks. 19×38×64 cm, do 25 kg',
    maxWeightG: 25_000,
  },
  C: {
    size: 'C',
    label: 'C',
    dimensionsLabel: 'maks. 41×38×64 cm, do 25 kg',
    maxWeightG: 25_000,
  },
};

export interface ShippingOption {
  method: ShippingMethod;
  parcelSize: ParcelSize;
  priceMinor: number;
  originalPriceMinor: number;
  freeShippingApplied: boolean;
  currency: 'PLN';
}

const PARCEL_RANK: Record<ParcelSize, number> = {
  XS: 0,
  A: 1,
  B: 2,
  C: 3,
};

/**
 * Authoritative flat shipping rates in integer grosz (PLN) — Gate G2 / M13.
 * Includes packaging buffer over 2026 InPost retail rates.
 */
const SHIPPING_RATE_TABLE: Record<ShippingMethod, Record<ParcelSize, number>> = {
  inpost_locker: {
    XS: 1199,
    A: 1699,
    B: 1899,
    C: 2099,
  },
  courier: {
    XS: 1499,
    A: 1999,
    B: 2299,
    C: 2599,
  },
};

export const SHIPPING_METHODS: readonly ShippingMethod[] = ['inpost_locker', 'courier'];

/**
 * Resolves the largest parcel size required for a single-parcel order (`C > B > A > XS`, default `'A'`).
 */
export function resolveMaxParcelSize(sizes: readonly ParcelSize[]): ParcelSize {
  if (sizes.length === 0) return 'A';
  let max: ParcelSize = sizes[0];
  for (let i = 1; i < sizes.length; i++) {
    const size = sizes[i];
    if (PARCEL_RANK[size] > PARCEL_RANK[max]) {
      max = size;
    }
  }
  return max;
}

/**
 * Resolves effective parcel size from both item dimensions and total cart weight.
 * `XS` (Mini Paczka) is allowed ONLY when all items are `XS` and total weight <= 3000 g; otherwise bumps to `A`.
 */
export function resolveEffectiveParcelSize(
  items: ReadonlyArray<{ parcelSize: ParcelSize; weightG?: number | null; qty?: number }>,
): ParcelSize {
  if (items.length === 0) return 'A';
  const maxSize = resolveMaxParcelSize(items.map((item) => item.parcelSize));
  const totalWeightG = items.reduce(
    (sum, item) =>
      sum + Math.max(0, Number(item.weightG ?? 0)) * Math.max(1, Number(item.qty ?? 1)),
    0,
  );
  if (maxSize === 'XS' && totalWeightG > MINI_PARCEL_MAX_WEIGHT_G) {
    return 'A';
  }
  return maxSize;
}

/**
 * Computes authoritative server-side shipping price for a given method, parcel size, and cart subtotal.
 * Free InPost Paczkomat applies strictly when `subtotalMinor >= 20000` (200,00 zł).
 */
export function getShippingOption(
  method: ShippingMethod,
  maxParcelSize: ParcelSize,
  subtotalMinor = 0,
): ShippingOption {
  const originalPriceMinor = SHIPPING_RATE_TABLE[method][maxParcelSize];
  const freeShippingApplied =
    method === 'inpost_locker' && subtotalMinor >= FREE_LOCKER_SHIPPING_THRESHOLD_MINOR;

  return {
    method,
    parcelSize: maxParcelSize,
    priceMinor: freeShippingApplied ? 0 : originalPriceMinor,
    originalPriceMinor,
    freeShippingApplied,
    currency: 'PLN',
  };
}

/**
 * Returns all available server-computed shipping options for a given parcel size and subtotal.
 */
export function getShippingOptions(maxParcelSize: ParcelSize, subtotalMinor = 0): ShippingOption[] {
  return SHIPPING_METHODS.map((method) => getShippingOption(method, maxParcelSize, subtotalMinor));
}
