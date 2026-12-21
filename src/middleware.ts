import { defineMiddleware } from 'astro:middleware';
import {
  API_CSP_HEADER,
  buildCspDirectives,
  buildSecurityHeaders,
  extractInlineCspHashes,
  formatCspHeader,
} from './lib/security/csp';

/**
 * Applies enforced HTTP security headers and SHA-256 CSP hashing to all on-demand SSR/API responses.
 * Static prerendered pages receive their hashed CSP via `src/lib/security/astro-csp-headers.ts` in `_headers`.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered) {
    return next();
  }

  const response = await next();
  const pathname = context.url.pathname;
  const isHttps = context.url.protocol === 'https:';
  const contentType = response.headers.get('content-type');
  const headers = new Headers(response.headers);

  if (contentType?.toLowerCase().includes('text/html')) {
    const html = await response.text();
    const { scriptHashes, styleHashes } = await extractInlineCspHashes(html);
    const cspHeader = formatCspHeader(
      buildCspDirectives({
        scriptHashes,
        styleHashes,
        includeInPostGeowidget: pathname === '/kasa',
        upgradeInsecureRequests: isHttps,
      }),
    );
    const securityHeaders = buildSecurityHeaders({
      pathname,
      contentType,
      isHttps,
      cspHeader,
    });
    for (const [key, value] of Object.entries(securityHeaders)) {
      headers.set(key, value);
    }

    return new Response(html, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  const securityHeaders = buildSecurityHeaders({
    pathname,
    contentType,
    isHttps,
    cspHeader: API_CSP_HEADER,
  });
  for (const [key, value] of Object.entries(securityHeaders)) {
    headers.set(key, value);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
});
