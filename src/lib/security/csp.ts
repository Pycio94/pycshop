export interface CspOptions {
  /** Optional inline script hashes (e.g. `'sha256-...'`) emitted by Astro in M15. */
  scriptHashes?: string[];
  /** Optional report URI/endpoint for CSP-Report-Only rollouts. */
  reportUri?: string;
  /** Whether to include `upgrade-insecure-requests` (default `true`). */
  upgradeInsecureRequests?: boolean;
  /** Include InPost Geowidget v5 hosts (scoped strictly to `/kasa`, never public pages). */
  includeInPostGeowidget?: boolean;
}

export type CspDirectives = Record<string, string[]>;

/**
 * Canonical Content Security Policy directives (SPEC.md §5.5).
 * Because payments use Stripe Hosted Checkout redirect (`checkout.stripe.com`),
 * no `js.stripe.com` script or Stripe iframe is required on `/kasa`.
 * InPost Geowidget v5 hosts are enabled strictly when `includeInPostGeowidget` is `true` (`/kasa`).
 */
export function buildCspDirectives(options: CspOptions = {}): CspDirectives {
  const scriptSrc = [
    "'self'",
    'https://challenges.cloudflare.com',
    ...(options.includeInPostGeowidget ? ['https://geowidget.inpost.pl'] : []),
    ...(options.scriptHashes ?? []),
  ];
  const styleSrc = options.includeInPostGeowidget
    ? ["'self'", "'unsafe-inline'", 'https://geowidget.inpost.pl']
    : ["'self'"];
  const imgSrc = [
    "'self'",
    'data:',
    'https://cdn.sanity.io',
    ...(options.includeInPostGeowidget
      ? ['https://*.inpost.pl', 'https://*.openstreetmap.org']
      : []),
  ];
  const connectSrc = [
    "'self'",
    'https://*.ingest.de.sentry.io',
    ...(options.includeInPostGeowidget
      ? ['https://geowidget.inpost.pl', 'https://*.inpost.pl']
      : []),
  ];

  const directives: CspDirectives = {
    'default-src': ["'self'"],
    'script-src': scriptSrc,
    'style-src': styleSrc,
    'img-src': imgSrc,
    'media-src': ["'self'", 'https://cdn.sanity.io'],
    'font-src': ["'self'"],
    'connect-src': connectSrc,
    'frame-src': ['https://challenges.cloudflare.com'],
    'form-action': ["'self'", 'https://checkout.stripe.com'],
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
    'frame-ancestors': ["'none'"],
  };

  if (options.reportUri) {
    directives['report-uri'] = [options.reportUri];
  }

  if (options.upgradeInsecureRequests !== false) {
    directives['upgrade-insecure-requests'] = [];
  }

  return directives;
}

/**
 * Serializes CSP directives into a valid HTTP header value.
 */
export function formatCspHeader(directives: CspDirectives): string {
  return Object.entries(directives)
    .map(([name, values]) => (values.length > 0 ? `${name} ${values.join(' ')}` : name))
    .join('; ');
}
