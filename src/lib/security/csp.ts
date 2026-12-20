export interface CspOptions {
  /** Optional inline script hashes (e.g. `'sha256-...'`) emitted by Astro in M15. */
  scriptHashes?: string[];
  /** Optional report URI/endpoint for CSP-Report-Only rollouts. */
  reportUri?: string;
  /** Whether to include `upgrade-insecure-requests` (default `true`). */
  upgradeInsecureRequests?: boolean;
}

export type CspDirectives = Record<string, string[]>;

/**
 * Canonical Content Security Policy directives (SPEC.md §5.5).
 * Because payments use Stripe Hosted Checkout redirect (`checkout.stripe.com`),
 * no `js.stripe.com` script or Stripe iframe is required on `/kasa`.
 */
export function buildCspDirectives(options: CspOptions = {}): CspDirectives {
  const scriptSrc = [
    "'self'",
    'https://challenges.cloudflare.com',
    ...(options.scriptHashes ?? []),
  ];

  const directives: CspDirectives = {
    'default-src': ["'self'"],
    'script-src': scriptSrc,
    'style-src': ["'self'"],
    'img-src': ["'self'", 'data:', 'https://cdn.sanity.io'],
    'media-src': ["'self'", 'https://cdn.sanity.io'],
    'font-src': ["'self'"],
    'connect-src': ["'self'", 'https://*.ingest.de.sentry.io'],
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
