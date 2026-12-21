export interface CspOptions {
  /** Inline `<script>` SHA-256 hashes (e.g. `'sha256-...'`). */
  scriptHashes?: string[];
  /** Inline `<style>` SHA-256 hashes (e.g. `'sha256-...'`). */
  styleHashes?: string[];
  /** Optional report URI/endpoint for CSP-Report-Only rollouts. */
  reportUri?: string;
  /** Whether to include `upgrade-insecure-requests` (default `true`). */
  upgradeInsecureRequests?: boolean;
  /** Include InPost Geowidget v5 hosts (scoped strictly to `/kasa`, never public pages). */
  includeInPostGeowidget?: boolean;
}

export type CspDirectives = Record<string, string[]>;

export const API_CSP_HEADER =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Initial HSTS ramp value (`SPEC.md` §5.5); raise to `max-age=31536000` after a clean prod week. */
export const HSTS_RAMP_HEADER = 'max-age=300';

export const PERMISSIONS_POLICY_HEADER = 'camera=(), microphone=(), geolocation=(), payment=()';

const SCRIPT_TAG_REGEX = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const STYLE_TAG_REGEX = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const SRC_ATTR_REGEX = /\bsrc\s*=/i;
const DATA_SCRIPT_TYPE_REGEX =
  /\btype\s*=\s*["']\s*(application\/ld\+json|application\/json)\s*["']/i;

const textEncoder = new TextEncoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

async function sha256CspHash(content: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(content));
  return `'sha256-${bytesToBase64(new Uint8Array(digest))}'`;
}

/**
 * Extracts unique, deterministically ordered Web Crypto SHA-256 hashes for executable
 * inline `<script>` and `<style>` elements in HTML (works in both `workerd` and Node).
 */
export async function extractInlineCspHashes(
  html: string,
): Promise<{ scriptHashes: string[]; styleHashes: string[] }> {
  const scriptSet = new Set<string>();
  const styleSet = new Set<string>();

  SCRIPT_TAG_REGEX.lastIndex = 0;
  for (const match of html.matchAll(SCRIPT_TAG_REGEX)) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    if (SRC_ATTR_REGEX.test(attrs)) continue;
    if (DATA_SCRIPT_TYPE_REGEX.test(attrs)) continue;
    if (!body.trim()) continue;
    scriptSet.add(await sha256CspHash(body));
  }

  STYLE_TAG_REGEX.lastIndex = 0;
  for (const match of html.matchAll(STYLE_TAG_REGEX)) {
    const body = match[1] ?? '';
    if (!body.trim()) continue;
    styleSet.add(await sha256CspHash(body));
  }

  return {
    scriptHashes: [...scriptSet],
    styleHashes: [...styleSet],
  };
}

/**
 * Canonical Content Security Policy directives (SPEC.md §5.5).
 * - Zero `'unsafe-inline'` or `'unsafe-eval'` in `script-src` everywhere.
 * - `<style>` elements are hash-locked via `style-src-elem` on all standard pages;
 *   inline `style="..."` attributes (LQIP `background-color`) are allowed via `style-src-attr`.
 * - Because payments use Stripe Hosted Checkout redirect (`checkout.stripe.com`),
 *   no `js.stripe.com` script or Stripe iframe is required on `/kasa`.
 * - InPost Geowidget v5 hosts are enabled strictly when `includeInPostGeowidget` is `true` (`/kasa`).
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
    : ["'self'", "'unsafe-inline'"];
  const styleSrcElem = options.includeInPostGeowidget
    ? ["'self'", "'unsafe-inline'", 'https://geowidget.inpost.pl']
    : ["'self'", ...(options.styleHashes ?? [])];
  const imgSrc = [
    "'self'",
    'data:',
    'https://cdn.sanity.io',
    ...(options.includeInPostGeowidget
      ? ['blob:', 'https://*.inpost.pl', 'https://*.openstreetmap.org']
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
    'style-src-elem': styleSrcElem,
    'style-src-attr': ["'unsafe-inline'"],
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

function isSensitiveReferrerPath(pathname: string): boolean {
  return (
    pathname.startsWith('/zamowienie/') ||
    pathname.startsWith('/lista/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname.startsWith('/api/admin')
  );
}

function isNoIndexPath(pathname: string): boolean {
  return (
    pathname === '/kasa' ||
    pathname.startsWith('/kasa/') ||
    pathname.startsWith('/zamowienie/') ||
    pathname.startsWith('/lista/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/dev/')
  );
}

/**
 * Builds canonical HTTP security headers for SSR HTML and API responses (`SPEC.md` §5.5).
 */
export function buildSecurityHeaders(options: {
  pathname: string;
  contentType: string | null;
  isHttps: boolean;
  cspHeader?: string;
  reportOnly?: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': PERMISSIONS_POLICY_HEADER,
    'Referrer-Policy': isSensitiveReferrerPath(options.pathname)
      ? 'no-referrer'
      : 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy':
      options.pathname === '/kasa' ? 'same-origin-allow-popups' : 'same-origin',
  };

  if (isNoIndexPath(options.pathname)) {
    headers['X-Robots-Tag'] = 'noindex, nofollow';
  }

  if (options.isHttps) {
    headers['Strict-Transport-Security'] = HSTS_RAMP_HEADER;
  }

  const cspHeaderName = options.reportOnly
    ? 'Content-Security-Policy-Report-Only'
    : 'Content-Security-Policy';
  headers[cspHeaderName] = options.cspHeader ?? API_CSP_HEADER;

  return headers;
}
