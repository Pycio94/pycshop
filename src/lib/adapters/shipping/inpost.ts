import { PARCEL_SPECS, type ParcelSize } from '../../domain/shipping';

export const INPOST_GEOWIDGET_JS_URL = 'https://geowidget.inpost.pl/inpost-geowidget.js';
export const INPOST_GEOWIDGET_CSS_URL = 'https://geowidget.inpost.pl/inpost-geowidget.css';

const LOCKER_CODE_REGEX = /^[A-Z]{3}[0-9A-Z]{2,5}$/;

export interface SelectedLockerPoint {
  lockerCode: string;
  addressLine: string;
  city: string;
  postalCode: string;
  description: string;
}

export const FALLBACK_LOCKER_PRESETS: readonly SelectedLockerPoint[] = [
  {
    lockerCode: 'WAW01A',
    addressLine: 'ul. Złota 44, 00-120 Warszawa',
    city: 'Warszawa',
    postalCode: '00-120',
    description: 'Centrum — wejście od ul. Złotej',
  },
  {
    lockerCode: 'KRA12M',
    addressLine: 'ul. Pawia 5, 31-154 Kraków',
    city: 'Kraków',
    postalCode: '31-154',
    description: 'Galeria Krakowska — parking',
  },
  {
    lockerCode: 'WRO08M',
    addressLine: 'ul. Powstańców Śląskich 95, 53-332 Wrocław',
    city: 'Wrocław',
    postalCode: '53-332',
    description: 'Sky Tower — poziom 0',
  },
  {
    lockerCode: 'POZ05M',
    addressLine: 'ul. Matyi 2, 61-586 Poznań',
    city: 'Poznań',
    postalCode: '61-586',
    description: 'Avenida — przy wejściu głównym',
  },
  {
    lockerCode: 'GDA04M',
    addressLine: 'al. Grunwaldzka 141, 80-264 Gdańsk',
    city: 'Gdańsk',
    postalCode: '80-264',
    description: 'Wrzeszcz — obok stacji paliw',
  },
];

/**
 * Reads the public domain-scoped InPost Geowidget v5 identifier (`PUBLIC_INPOST_GEOWIDGET_ID`).
 * Intentionally avoids `TOKEN`/`KEY` in the name so `parseServerEnv`'s `PUBLIC_` secret guard stays strict.
 */
export function getInPostGeowidgetToken(): string | undefined {
  const raw = (import.meta.env as Record<string, string | undefined>).PUBLIC_INPOST_GEOWIDGET_ID;
  return raw && raw.trim().length > 0 ? raw.trim() : undefined;
}

/**
 * Validates and normalizes an `onpointselect` event payload emitted by `<inpost-geowidget>`.
 */
export function normalizeInPostPoint(raw: unknown): SelectedLockerPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as {
    name?: unknown;
    location_description?: unknown;
    address?: { line1?: unknown; line2?: unknown };
    address_details?: {
      city?: unknown;
      street?: unknown;
      building_number?: unknown;
      post_code?: unknown;
    };
  };

  if (typeof candidate.name !== 'string') return null;
  const lockerCode = candidate.name.trim().toUpperCase();
  if (!LOCKER_CODE_REGEX.test(lockerCode)) return null;

  const details = candidate.address_details;
  const street = typeof details?.street === 'string' ? details.street.trim() : '';
  const building =
    typeof details?.building_number === 'string' ? details.building_number.trim() : '';
  const postalCode = typeof details?.post_code === 'string' ? details.post_code.trim() : '';
  const city = typeof details?.city === 'string' ? details.city.trim() : '';

  const line1FromDetails = [street, building].filter(Boolean).join(' ');
  const line2FromDetails = [postalCode, city].filter(Boolean).join(' ');
  const fallbackLine = [
    typeof candidate.address?.line1 === 'string' ? candidate.address.line1.trim() : '',
    typeof candidate.address?.line2 === 'string' ? candidate.address.line2.trim() : '',
  ]
    .filter(Boolean)
    .join(', ');

  const addressLine =
    [line1FromDetails, line2FromDetails].filter(Boolean).join(', ') || fallbackLine || lockerCode;
  const description =
    typeof candidate.location_description === 'string' ? candidate.location_description.trim() : '';

  return {
    lockerCode,
    addressLine,
    city,
    postalCode,
    description,
  };
}

let geowidgetPromise: Promise<boolean> | null = null;

/**
 * Lazily injects InPost Geowidget v5 CSS + JS on first user click inside `/kasa`.
 * Never runs during SSR or on public pages.
 */
export function loadInPostGeowidgetAssets(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (window.customElements?.get('inpost-geowidget')) {
    return Promise.resolve(true);
  }
  if (geowidgetPromise) {
    return geowidgetPromise;
  }

  geowidgetPromise = new Promise<boolean>((resolve) => {
    if (!document.querySelector(`link[href="${INPOST_GEOWIDGET_CSS_URL}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = INPOST_GEOWIDGET_CSS_URL;
      document.head.appendChild(link);
    }

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${INPOST_GEOWIDGET_JS_URL}"]`,
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener(
        'error',
        () => {
          geowidgetPromise = null;
          resolve(false);
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = INPOST_GEOWIDGET_JS_URL;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', () => resolve(true), { once: true });
    script.addEventListener(
      'error',
      () => {
        geowidgetPromise = null;
        resolve(false);
      },
      { once: true },
    );
    document.head.appendChild(script);
  });

  return geowidgetPromise;
}

/**
 * Builds the official Polish InPost shipment tracking URL for a tracking number.
 */
export function buildInPostTrackingUrl(trackingNumber: string): string {
  return `https://inpost.pl/sledzenie-przesylek?number=${encodeURIComponent(trackingNumber.trim())}`;
}

export type ParsedShippingData =
  | { kind: 'inpost_locker'; lockerCode: string; lockerAddress?: string }
  | { kind: 'courier'; street: string; postalCode: string; city: string }
  | { kind: 'raw'; raw: string };

/**
 * Parses `orders.shipping_data` JSON safely for admin display and carrier copy blocks.
 */
export function parseShippingData(
  shippingMethod: string,
  shippingDataJson: string,
): ParsedShippingData {
  try {
    const parsed = JSON.parse(shippingDataJson) as {
      lockerCode?: unknown;
      lockerAddress?: unknown;
      street?: unknown;
      postalCode?: unknown;
      city?: unknown;
    };
    if (shippingMethod === 'inpost_locker' && typeof parsed.lockerCode === 'string') {
      return {
        kind: 'inpost_locker',
        lockerCode: parsed.lockerCode.trim().toUpperCase(),
        ...(typeof parsed.lockerAddress === 'string' && parsed.lockerAddress.trim().length > 0
          ? { lockerAddress: parsed.lockerAddress.trim() }
          : {}),
      };
    }
    if (
      shippingMethod === 'courier' &&
      typeof parsed.street === 'string' &&
      typeof parsed.postalCode === 'string' &&
      typeof parsed.city === 'string'
    ) {
      return {
        kind: 'courier',
        street: parsed.street.trim(),
        postalCode: parsed.postalCode.trim(),
        city: parsed.city.trim(),
      };
    }
  } catch {
    // Fallback to raw text
  }
  return { kind: 'raw', raw: shippingDataJson };
}

/**
 * Produces a clean plain-text Polish shipping block for pasting into InPost Manager Paczek / InPost Mobile.
 */
export function formatCarrierCopyText(order: {
  publicNumber: string;
  fullName: string;
  email: string;
  phone: string;
  shippingMethod: string;
  shippingData: string;
  effectiveParcelSize: ParcelSize;
  totalWeightG: number;
  items: ReadonlyArray<{ sku: string; title_snapshot: string; qty: number }>;
}): string {
  const parsed = parseShippingData(order.shippingMethod, order.shippingData);
  const spec = PARCEL_SPECS[order.effectiveParcelSize];
  const destinationLines =
    parsed.kind === 'inpost_locker'
      ? [
          `Metoda: InPost Paczkomat 24/7`,
          `Paczkomat: ${parsed.lockerCode}${parsed.lockerAddress ? ` (${parsed.lockerAddress})` : ''}`,
        ]
      : parsed.kind === 'courier'
        ? [
            `Metoda: Kurier pod adres`,
            `Adres: ${parsed.street}, ${parsed.postalCode} ${parsed.city}`,
          ]
        : [`Metoda: ${order.shippingMethod}`, `Dane: ${parsed.raw}`];

  const weightLabel = order.totalWeightG > 0 ? `${order.totalWeightG} g` : 'niepodana';
  const itemLines = order.items.map(
    (item) => `- ${item.qty}× ${item.sku} (${item.title_snapshot})`,
  );

  return [
    `Zamówienie: ${order.publicNumber}`,
    ...destinationLines,
    `Gabaryt: ${spec.label} (${spec.dimensionsLabel}) | Waga łączna: ${weightLabel}`,
    `Odbiorca: ${order.fullName}`,
    `Telefon: ${order.phone}`,
    `E-mail: ${order.email}`,
    `Zawartość:`,
    ...itemLines,
  ].join('\n');
}
